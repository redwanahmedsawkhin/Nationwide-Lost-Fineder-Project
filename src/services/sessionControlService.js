'use strict';

const db = require('../config/database');

let ioInstance = null;

function bindSocketIo(io) {
  ioInstance = io;
}

/**
 * Revokes all persistent database sessions belonging to `userId` and disconnects
 * any live Socket.IO connections authenticated as that user.
 */
async function invalidateUserSessions(userId) {
  const targetId = Number(userId);
  if (!Number.isFinite(targetId) || targetId <= 0) {
    return { sessionsRevoked: 0, socketsDisconnected: 0 };
  }

  let sessionsRevoked = 0;
  try {
    // Broad SQL pre-filter followed by exact JSON parsing to avoid partial ID matches (e.g. 1 matching 10)
    const [rows] = await db.query(
      'SELECT session_id, data FROM sessions WHERE data LIKE ?',
      [`%"userId":${targetId}%`]
    );
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.data);
        if (parsed && Number(parsed.userId) === targetId) {
          await db.execute('DELETE FROM sessions WHERE session_id = ?', [row.session_id]);
          sessionsRevoked += 1;
        }
      } catch (_) {
        // Ignore malformed session rows
      }
    }
  } catch (err) {
    console.error('[SessionControl] Failed to revoke DB sessions:', err.message);
  }

  let socketsDisconnected = 0;
  if (ioInstance) {
    try {
      const room = `user:${targetId}`;
      const sockets = await ioInstance.in(room).fetchSockets();
      socketsDisconnected = sockets.length;
      ioInstance.in(room).disconnectSockets(true);
    } catch (err) {
      console.error('[SessionControl] Failed to disconnect Socket.IO rooms:', err.message);
    }
  }

  return { sessionsRevoked, socketsDisconnected };
}

module.exports = {
  bindSocketIo,
  invalidateUserSessions
};
