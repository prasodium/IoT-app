// ─── In-memory device tracking ───────────────────────────────────────────────
// Maps hexcode → socket instance (only devices currently connected via WebSocket)
export const connectedDevices = new Map();

// ─── Gas-level throttle cache ────────────────────────────────────────────────
// Maps hexcode → { value: number, timestamp: number }
// Used to prevent the ESP32 from flooding Firestore with duplicate gas writes
export const lastGasCache = new Map();

// Minimum ms between Firestore gas writes for the SAME device
export const GAS_THROTTLE_MS = 5000;

/**
 * Returns true if a device is currently online.
 * Primary check: is there a live WebSocket connection?
 * Fallback:      was last_seen within the threshold? (for devices still on HTTP polling)
 *
 * @param {string} hexcode
 * @param {number} [lastSeenMillis=0]  — last_seen from Firestore (optional fallback)
 * @param {number} [thresholdMs=75000] — how stale last_seen can be before we say offline
 * @returns {boolean}
 */
export const isDeviceOnline = (hexcode, lastSeenMillis = 0, thresholdMs = 75000) => {
    // If device has a live WebSocket → definitely online
    if (connectedDevices.has(hexcode)) return true;

    // Fallback for devices that haven't migrated to WebSocket yet
    if (lastSeenMillis > 0 && (Date.now() - lastSeenMillis) < thresholdMs) return true;

    return false;
};
