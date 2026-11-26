import db, { admin } from '../dbConfig.js';
import { connectedDevices, isDeviceOnline } from './socketStore.js';

const MOTORS_COLLECTION = 'motors';

const DEFAULT_INTERVAL_MS = 30000;
const MIN_SLEEP_MS = 1000;
const FALLBACK_MAX_SLEEP_MS = 5 * 60 * 1000;

let schedulerTimer = null;
let schedulerRunning = false;
let schedulerConfig = {
    baseIntervalMs: DEFAULT_INTERVAL_MS,
    maxSleepMs: Math.max(DEFAULT_INTERVAL_MS, FALLBACK_MAX_SLEEP_MS),
};

/**
 * Background Scheduler Service
 *
 * Runs on a configurable interval and:
 *  1. Checks all motors for an expired motorTurnOffTime → turns them OFF
 *  2. Checks all motors' schedules for time-triggered events → turns them ON
 */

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

/**
 * Matches a schedule entry against the IST system time.
 */
const matchesSchedule = (schedule, now) => {
    const ist = getIstParts(now);
    const currentH = ist.hour;
    const currentM = ist.minute;
    const currentDay = ist.dayOfWeek;
    const currentDate = ist.dayOfMonth;
    const currentMonth = ist.month;
    const currentYear = ist.year;

    if (schedule.hour !== currentH || schedule.minute !== currentM) return false;

    if (schedule.type === 'everyday') return true;
    if (schedule.type === 'weekly' && schedule.day === currentDay) return true;
    if (schedule.type === 'particular') {
        const targetYear = schedule.year < 100 ? 2000 + schedule.year : schedule.year;
        return (
            schedule.date === currentDate &&
            schedule.month === currentMonth &&
            targetYear === currentYear
        );
    }
    return false;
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
 * Processes one motor document
 */
const processMotor = (data, now) => {
    const updates = {};
    let changed = false;
    let shouldRecalcNextTriggerAt = false;

    const schedules = data.schedules || [];
    let newMotorState = data.current_on;
    let newMotorTurnOffTime = data.motorTurnOffTime;
    let updatedSchedules = [...schedules];

    // 1. Check Timer Expiry
    const motorTurnOffTimeMillis = data.motorTurnOffTime && typeof data.motorTurnOffTime.toMillis === 'function'
        ? data.motorTurnOffTime.toMillis()
        : data.motorTurnOffTime;

    if (data.current_on === true && motorTurnOffTimeMillis && now.getTime() >= motorTurnOffTimeMillis) {
        console.log(`[Scheduler] Timer expired for "${data.hexcode}". Turning OFF.`);
        newMotorState = false;
        newMotorTurnOffTime = null;
        changed = true;
    }

    // 2. Check Scheduled Triggers
    for (let i = 0; i < schedules.length; i++) {
        const s = schedules[i];
        if (!matchesSchedule(s, now)) continue;

        // PREVENTION: Don't trigger if already ON and this schedule was likely the cause 
        // (Prevents pulsing every 30s during the same minute)
        if (data.current_on === true && data.lastTriggeredScheduleId === s.id) continue;

        // If motor is offline, don't turn it on — flag it as missed
        if (data.isOnline === false) {
            // Only update if we haven't already flagged this schedule in THIS minute
            const lastMissed = data.missedScheduleTimestamp && typeof data.missedScheduleTimestamp.toMillis === 'function' 
                ? data.missedScheduleTimestamp.toMillis() 
                : 0;
            const alreadyFlaggedThisMinute = (now.getTime() - lastMissed) < 10000;

            if (data.lastTriggeredScheduleId === s.id && alreadyFlaggedThisMinute) continue;

            console.log(`[Scheduler] Motor "${data.hexcode}" is OFFLINE. Skipping schedule "${s.id}".`);
            updates.missedScheduleReason = `offline`;
            updates.lastTriggeredScheduleId = s.id;
            updates.missedScheduleTimestamp = admin.firestore.Timestamp.fromDate(now);
            changed = true;
            shouldRecalcNextTriggerAt = true;

            if (s.type === 'particular') {
                updatedSchedules = updatedSchedules.filter((sch) => sch.id !== s.id);
            }
            continue;
        }

        console.log(`[Scheduler] Triggering "${s.id}" for "${data.hexcode}" at ${now.toISOString()}`);
        newMotorState = true;
        changed = true;
        updates.lastTriggeredScheduleId = s.id; // Mark this ID as triggered
        shouldRecalcNextTriggerAt = true;

        if (s.duration && s.duration > 0) {
            newMotorTurnOffTime = admin.firestore.Timestamp.fromMillis(now.getTime() + s.duration * 60000);
        } else {
            newMotorTurnOffTime = null;
        }

        if (s.type === 'particular') {
            updatedSchedules = updatedSchedules.filter((sch) => sch.id !== s.id);
        }
    }

    if (changed) {
        updates.current_on = newMotorState;
        updates.motorTurnOffTime = newMotorTurnOffTime;
        if (newMotorState === true) {
            updates.starttime = admin.firestore.Timestamp.fromDate(now);
        }
    }

    if (updatedSchedules.length !== schedules.length) {
        updates.schedules = updatedSchedules;
        shouldRecalcNextTriggerAt = true;
    }

    if (shouldRecalcNextTriggerAt) {
        const next = getNextTriggerAt(updatedSchedules, now);
        updates.nextTriggerAt = next ? admin.firestore.Timestamp.fromDate(next) : null;
    }

    return { updates, changed: Object.keys(updates).length > 0 };
};

/**
 * Main scheduler tick
 */
export const runSchedulerTick = async () => {
    try {
        const now = new Date();

        const nowTs = admin.firestore.Timestamp.fromDate(now);
        const [onSnapshot, dueSnapshot] = await Promise.all([
            db.collection(MOTORS_COLLECTION).where('current_on', '==', true).get(),
            db.collection(MOTORS_COLLECTION).where('nextTriggerAt', '<=', nowTs).get(),
        ]);

        if (onSnapshot.empty && dueSnapshot.empty) {
            const nextSnapshot = await db
                .collection(MOTORS_COLLECTION)
                .where('nextTriggerAt', '>', nowTs)
                .orderBy('nextTriggerAt')
                .limit(1)
                .get();

            if (nextSnapshot.empty) {
                return schedulerConfig.maxSleepMs;
            }

            const nextAt = nextSnapshot.docs[0].data().nextTriggerAt;
            const nextAtMillis = nextAt && typeof nextAt.toMillis === 'function'
                ? nextAt.toMillis()
                : 0;
            const delayMs = Math.max(MIN_SLEEP_MS, nextAtMillis - now.getTime());
            return Math.min(delayMs, schedulerConfig.maxSleepMs);
        }

        const istStr = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
        console.log(`[Scheduler] Tick | IST: ${istStr} | UTC: ${now.toISOString()}`);

        const batch = db.batch();
        let batchHasWrites = false;
        const pendingEmits = [];

        const docsById = new Map();
        onSnapshot.forEach((doc) => docsById.set(doc.id, doc));
        dueSnapshot.forEach((doc) => docsById.set(doc.id, doc));

        docsById.forEach((doc) => {
            const rawData = doc.data();
            // Compute isOnline from last_seen (same logic as motorService)
            const lastSeenMillis = rawData.last_seen && typeof rawData.last_seen.toMillis === 'function'
                ? rawData.last_seen.toMillis()
                : 0;
            // Fix #2: Use centralized isDeviceOnline (WebSocket-aware)
            const isOnline = isDeviceOnline(doc.id, lastSeenMillis);

            const data = { hexcode: doc.id, ...rawData, isOnline };
            const { updates, changed } = processMotor(data, now);

            if (changed) {
                batch.update(doc.ref, updates);
                batchHasWrites = true;
                
                if (updates.current_on !== undefined) {
                    pendingEmits.push({ 
                        hexcode: doc.id, 
                        state: updates.current_on ? "ON" : "OFF" 
                    });
                }
            }
        });

        if (batchHasWrites) {
            await batch.commit();
            pendingEmits.forEach(msg => {
                const s = connectedDevices.get(msg.hexcode);
                if (s) {
                    s.emit('motor_command', { state: msg.state });
                }
            });
        }
        return schedulerConfig.baseIntervalMs;
    } catch (error) {
        console.error('[Scheduler] Error:', error.message);
    }
    return schedulerConfig.baseIntervalMs;
};

export const startScheduler = (intervalMs = 30000) => {
    if (schedulerRunning) return;

    schedulerRunning = true;
    schedulerConfig = {
        baseIntervalMs: intervalMs,
        maxSleepMs: Math.max(intervalMs, FALLBACK_MAX_SLEEP_MS),
    };

    console.log(`[Scheduler] Started (IST Aware). Base Interval: ${intervalMs / 1000}s`);

    const scheduleNextTick = (delayMs) => {
        if (!schedulerRunning) return;
        const safeDelay = Math.min(
            Math.max(delayMs ?? schedulerConfig.baseIntervalMs, MIN_SLEEP_MS),
            schedulerConfig.maxSleepMs
        );

        schedulerTimer = setTimeout(async () => {
            const nextDelay = await runSchedulerTick();
            scheduleNextTick(nextDelay);
        }, safeDelay);
    };

    scheduleNextTick(0);
};
