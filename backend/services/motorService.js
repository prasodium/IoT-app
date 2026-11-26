import db, { admin } from '../dbConfig.js';
import { isDeviceOnline } from './socketStore.js';

const MOTORS_COLLECTION = 'motors';

// ─── Helpers ─────────────────────────────────────────────────────────────────
const IST_OFFSET_MS = 330 * 60000;

const getIstParts = (now) => {
    const istDate = new Date(now.getTime() + IST_OFFSET_MS);
    return {
        hour: istDate.getUTCHours(),
        minute: istDate.getUTCMinutes(),
        dayOfWeek: istDate.getUTCDay(),
        dayOfMonth: istDate.getUTCDate(),
        month: istDate.getUTCMonth() + 1,
        year: istDate.getUTCFullYear(),
    };
};

const istToUtcDate = (year, month, day, hour, minute) => {
    const utcMillis = Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MS;
    return new Date(utcMillis);
};

const getNextOccurrence = (schedule, now) => {
    const ist = getIstParts(now);
    const nowMillis = now.getTime();
    const targetHour = schedule.hour;
    const targetMinute = schedule.minute;

    if (schedule.type === 'everyday') {
        let candidate = istToUtcDate(ist.year, ist.month, ist.dayOfMonth, targetHour, targetMinute);
        if (candidate.getTime() < nowMillis) {
            candidate = new Date(candidate.getTime() + 24 * 60 * 60 * 1000);
        }
        return candidate;
    }

    if (schedule.type === 'weekly') {
        const deltaDays = (schedule.day - ist.dayOfWeek + 7) % 7;
        let candidate = istToUtcDate(ist.year, ist.month, ist.dayOfMonth, targetHour, targetMinute);
        candidate = new Date(candidate.getTime() + deltaDays * 24 * 60 * 60 * 1000);
        if (candidate.getTime() < nowMillis) {
            candidate = new Date(candidate.getTime() + 7 * 24 * 60 * 60 * 1000);
        }
        return candidate;
    }

    if (schedule.type === 'particular') {
        const targetYear = schedule.year < 100 ? 2000 + schedule.year : schedule.year;
        const candidate = istToUtcDate(targetYear, schedule.month, schedule.date, targetHour, targetMinute);
        if (candidate.getTime() < nowMillis) return null;
        return candidate;
    }

    return null;
};

const getNextTriggerAt = (schedules, now) => {
    if (!Array.isArray(schedules) || schedules.length === 0) return null;
    let next = null;
    for (const s of schedules) {
        const candidate = getNextOccurrence(s, now);
        if (!candidate) continue;
        if (!next || candidate.getTime() < next.getTime()) {
            next = candidate;
        }
    }
    return next;
};

/**
 * Fetches a motor document by hexcode.
 * Throws 404 if not found.
 * @param {string} hexcode
 * @returns {Promise<FirebaseFirestore.DocumentSnapshot>}
 */
const getMotorDoc = async (hexcode) => {
    const snapshot = await db.collection(MOTORS_COLLECTION).doc(hexcode).get();
    if (!snapshot.exists) {
        const err = new Error(`Motor with hexcode "${hexcode}" not found.`);
        err.statusCode = 404;
        throw err;
    }
    return snapshot;
};

// ─── Service Functions ────────────────────────────────────────────────────────

/**
 * Links an unlinked motor to a user.
 * A motor can only be linked once (user_conn is immutable once set).
 *
 * @param {string} username  - authenticated user's username
 * @param {string} hexcode   - IoT device hexcode
 * @returns {Promise<{ hexcode: string, user_conn: string }>}
 */
export const linkMotor = async (username, hexcode, nickname) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== null && data.user_conn !== undefined) {
        const err = new Error(
            'This motor is already linked to a user and cannot be re-linked.'
        );
        err.statusCode = 409;
        throw err;
    }

    const updates = { user_conn: username };
    if (nickname) {
        updates.nickname = nickname;
    }

    await db.collection(MOTORS_COLLECTION).doc(hexcode).update(updates);

    return { hexcode, user_conn: username, nickname };
};

/**
 * Renames a motor associated with the authenticated user.
 *
 * @param {string} username  - authenticated user's username
 * @param {string} hexcode   - IoT device hexcode
 * @param {string} nickname   - New name for the motor
 * @returns {Promise<{ hexcode: string, nickname: string, message: string }>}
 */
export const renameMotor = async (username, hexcode, nickname) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    await db.collection(MOTORS_COLLECTION).doc(hexcode).update({ nickname });

    return { hexcode, nickname, message: 'Motor renamed successfully.' };
};

/**
 * Unlinks a motor from the authenticated user.
 * Resets user_conn to null and clears all user-specific data
 * (schedules, timer, motor state) so the motor can be re-linked.
 *
 * @param {string} username  - authenticated user's username
 * @param {string} hexcode   - IoT device hexcode
 * @returns {Promise<{ hexcode: string, message: string }>}
 */
export const unlinkMotor = async (username, hexcode) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    await db.collection(MOTORS_COLLECTION).doc(hexcode).update({
        user_conn: null,
        nickname: admin.firestore.FieldValue.delete(),
        schedules: [],
        current_on: false,
        motorTurnOffTime: null,
        nextTriggerAt: null,
    });

    return { hexcode, message: 'Motor unlinked successfully.' };
};

/**
 * Helper to calculate online status and attach hexcode from doc.id
 */
const processMotorData = (doc) => {
    const data = doc.data();
    const lastSeenMillis = data.last_seen ? data.last_seen.toMillis() : 0;
    const diff = admin.firestore.Timestamp.now().toMillis() - lastSeenMillis;
    
    // Fix #2: Use centralized isDeviceOnline which checks WebSocket first,
    // then falls back to Firestore last_seen timestamp
    const online = isDeviceOnline(doc.id, lastSeenMillis);

    return { 
        ...data,
        hexcode: doc.id,
        isOnline: online,
        last_seen_diff: diff / 1000 // Helpful for debugging
    };
};

/**
 * Returns all motors linked to the given user.
 *
 * @param {string} username
 * @returns {Promise<Array<Object>>}
 */
export const getMotorsByUser = async (username) => {
    const snapshot = await db
        .collection(MOTORS_COLLECTION)
        .where('user_conn', '==', username)
        .get();

    return snapshot.docs.map(processMotorData);
};

/**
 * Returns the status of a specific motor.
 * Validates that the motor belongs to the requesting user.
 *
 * @param {string} username
 * @param {string} hexcode
 * @returns {Promise<Object>}
 */
export const getMotorStatus = async (username, hexcode) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    return processMotorData(snapshot);
};

/**
 * Updates a motor's gas_level (called by IoT device).
 *
 * @param {string} hexcode
 * @param {number} gas_level
 * @returns {Promise<void>}
 */
export const updateGasLevel = async (hexcode, gas_level) => {
    await getMotorDoc(hexcode); // validates existence
    await db.collection(MOTORS_COLLECTION).doc(hexcode).update({ 
        gas_level,
        last_seen: admin.firestore.Timestamp.now() 
    });
};

/**
 * Fetches the current gas_level for a motor (one-time, ownership-checked).
 * Intended as the initial load before the SSE stream is opened.
 *
 * @param {string} username
 * @param {string} hexcode
 * @returns {Promise<{ hexcode: string, gas_level: number|null }>}
 */
export const getCurrentGasLevel = async (username, hexcode) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    return { hexcode, gas_level: data.gas_level ?? null };
};

/**
 * Sets up a Firestore real-time listener (onSnapshot) on a motor document.
 * Fires onData({ hexcode, gas_level, timestamp }) whenever gas_level changes.
 * Fires onError(err) on listener failure.
 *
 * The motor's ownership is validated BEFORE attaching the listener.
 * Call the returned unsubscribe() function to detach the listener (e.g. on SSE close).
 *
 * @param {string}   username
 * @param {string}   hexcode
 * @param {Function} onData   - called with { hexcode, gas_level, timestamp }
 * @param {Function} onError  - called with Error
 * @returns {Promise<Function>} unsubscribe  — call to stop listening
 */
export const subscribeToGasLevel = async (username, hexcode, onData, onError) => {
    // Validate ownership once before attaching the long-lived listener
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    const docRef = db.collection(MOTORS_COLLECTION).doc(hexcode);
    let lastGasLevel = data.gas_level; // track previous value to suppress non-gas-level updates

    const unsubscribe = docRef.onSnapshot(
        (docSnapshot) => {
            if (!docSnapshot.exists) return;

            const newData = docSnapshot.data();
            const newGasLevel = newData.gas_level ?? null;

            // Only emit an event when gas_level actually changed
            if (newGasLevel !== lastGasLevel) {
                lastGasLevel = newGasLevel;
                onData({ hexcode, gas_level: newGasLevel, timestamp: admin.firestore.Timestamp.now() });
            }
        },
        (err) => {
            onError(err);
        }
    );

    return unsubscribe;
};

/**
 * Updates motor on/off state and starttime (called by IoT device).
 * If motor turns ON with a duration, schedules the auto-off timestamp.
 * If motor turns ON without a duration, clears any existing timer.
 * If motor turns OFF, records starttime as the last start time.
 *
 * @param {string} hexcode
 * @param {boolean} motor      - true = ON, false = OFF
 * @param {number} [duration]  - optional, auto-off duration in minutes
 * @returns {Promise<Object>}
 */
export const updateMotorState = async (hexcode, motor, duration) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    const nowMillis = Date.now();
    const updates = { current_on: motor };

    if (motor === true) {
        // Motor turning ON: record start time
        updates.starttime = admin.firestore.Timestamp.now();

        if (duration && duration > 0) {
            updates.motorTurnOffTime = admin.firestore.Timestamp.fromMillis(nowMillis + duration * 60000); // minutes → ms
        } else {
            updates.motorTurnOffTime = null; // no timer
        }
    } else {
        // Motor turning OFF: preserve starttime as the last-started timestamp
        updates.motorTurnOffTime = null;
        // starttime stays as-is (last recorded ON time)
    }

    // updates.last_seen removed here because this may be a command from user. 
    // last_seen is updated via gas updates and device-status polling.
    await db.collection(MOTORS_COLLECTION).doc(hexcode).update(updates);

    return {
        hexcode,
        current_on: motor,
        starttime: motor ? updates.starttime : data.starttime,
        motorTurnOffTime: updates.motorTurnOffTime || null,
    };
};

/**
 * Returns the schedules for a specific motor (auth-gated, user must own motor).
 *
 * @param {string} username
 * @param {string} hexcode
 * @returns {Promise<Array>}
 */
export const getSchedules = async (username, hexcode) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    return data.schedules || [];
};

/**
 * Replaces the schedules array for a specific motor (auth-gated).
 *
 * @param {string} username
 * @param {string} hexcode
 * @param {Array} schedules
 * @returns {Promise<void>}
 */
export const updateSchedules = async (username, hexcode, schedules) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    const next = getNextTriggerAt(schedules, new Date());
    await db.collection(MOTORS_COLLECTION).doc(hexcode).update({
        schedules,
        nextTriggerAt: next ? admin.firestore.Timestamp.fromDate(next) : null,
    });
};

/**
 * Returns the current operational state for the IoT device itself.
 * No authentication/ownership check (device uses its own hexcode).
 * 
 * @param {string} hexcode
 * @returns {Promise<Object>} { hexcode, current_on, motorTurnOffTime }
 */
export const getDeviceStatus = async (hexcode) => {
    const docRef = db.collection(MOTORS_COLLECTION).doc(hexcode);
    const snapshot = await docRef.get();
    
    if (!snapshot.exists) {
        const err = new Error(`Motor with hexcode "${hexcode}" not found.`);
        err.statusCode = 404;
        throw err;
    }

    const data = snapshot.data();
    const { current_on, motorTurnOffTime, last_seen } = data;
    
    // Throttle last_seen updates to maximum once every 60 seconds (60000 ms)
    // This dramatically reduces Firestore write quota usage during 5s polling
    const nowMillis = Date.now();
    const lastSeenMillis = last_seen ? last_seen.toMillis() : 0;
    
    if (nowMillis - lastSeenMillis >= 60000) {
        await docRef.update({ last_seen: admin.firestore.Timestamp.now() });
    }

    return {
        hexcode,
        current_on: current_on ?? false,
        motorTurnOffTime: motorTurnOffTime ? motorTurnOffTime.toMillis() : null,
        serverTime: nowMillis
    };
};

/**
 * Clears the missedScheduleReason flag on a motor after the app
 * has shown the corresponding notification.
 *
 * @param {string} username
 * @param {string} hexcode
 * @returns {Promise<{ hexcode: string, message: string }>}
 */
export const clearMissedScheduleFlag = async (username, hexcode) => {
    const snapshot = await getMotorDoc(hexcode);
    const data = snapshot.data();

    if (data.user_conn !== username) {
        const err = new Error('You do not have access to this motor.');
        err.statusCode = 403;
        throw err;
    }

    await db.collection(MOTORS_COLLECTION).doc(hexcode).update({
        missedScheduleReason: admin.firestore.FieldValue.delete(),
        missedScheduleTimestamp: admin.firestore.FieldValue.delete(),
    });

    return { hexcode, message: 'Missed schedule flag cleared.' };
};
