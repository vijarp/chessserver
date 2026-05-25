const { WebSocketServer } = require('ws');

const port = 5174;
const wss = new WebSocketServer({ port });

console.log(`🚀 Real-Time Chess WebSocket Server started on port ${port}`);

// In-Memory Database
const db = {
  profiles: new Map(), // userId -> Profile
  challenges: new Map(), // challengeId -> Challenge
  games: new Map(), // gameId -> Game
};

// Client connections mapping: ws -> { userId, username, activeGameId }
const clients = new Map();

// Helper to broadcast to all clients
function broadcast(message) {
  const payload = JSON.stringify(message);
  for (const [client] of clients) {
    if (client.readyState === 1) {
      client.send(payload);
    }
  }
}

// Helper to broadcast to clients in a specific game
function broadcastToGame(gameId, message) {
  const payload = JSON.stringify(message);
  for (const [client, meta] of clients) {
    if (meta.activeGameId === gameId && client.readyState === 1) {
      client.send(payload);
    }
  }
}

// Send lobby data updates to everyone
function syncLobby() {
  const timeThreshold = Date.now() - 15000;
  
  // Clean up online list based on heartbeats
  const onlinePlayers = [];
  for (const profile of db.profiles.values()) {
    if (profile.is_online && new Date(profile.updated_at).getTime() > timeThreshold) {
      onlinePlayers.push(profile);
    } else if (profile.is_online) {
      profile.is_online = false;
      db.profiles.set(profile.id, profile);
    }
  }

  // Get pending challenges
  const openChallenges = [];
  for (const ch of db.challenges.values()) {
    if (ch.status === 'pending') {
      const challenger = db.profiles.get(ch.challenger_id);
      const challenged = ch.challenged_id ? db.profiles.get(ch.challenged_id) : null;
      openChallenges.push({
        ...ch,
        challenger,
        challenged,
      });
    }
  }

  broadcast({
    type: 'lobby_update',
    onlinePlayers,
    openChallenges,
  });
}

// Send presence update for a game
function syncPresence(gameId) {
  if (!gameId) return;
  const onlineUserIds = [];
  
  for (const [_, meta] of clients) {
    if (meta.activeGameId === gameId && meta.userId) {
      onlineUserIds.push(meta.userId);
    }
  }

  broadcastToGame(gameId, {
    type: 'presence_sync',
    gameId,
    onlineUserIds,
  });
}

wss.on('connection', (ws) => {
  console.log('🔌 New client connected');
  clients.set(ws, { userId: null, username: null, activeGameId: null });

  ws.on('message', (messageStr) => {
    let msg;
    try {
      msg = JSON.parse(messageStr);
    } catch (e) {
      console.error('Invalid JSON received:', messageStr);
      return;
    }

    const meta = clients.get(ws);
    if (!meta) return;

    switch (msg.type) {
      // 1. Auth Simulation
      case 'auth': {
        const { username } = msg;
        let userId = msg.userId;

        let profile;
        if (userId) {
          profile = db.profiles.get(userId);
        }

        // Search by username if no ID or if ID not found
        if (!profile) {
          for (const p of db.profiles.values()) {
            if (p.username.toLowerCase() === username.toLowerCase()) {
              profile = p;
              break;
            }
          }
        }

        // Create profile if it does not exist
        if (!profile) {
          userId = userId || 'usr_' + Math.random().toString(36).substring(2, 11);
          profile = {
            id: userId,
            username,
            rating: 1500,
            is_online: true,
            updated_at: new Date().toISOString(),
          };
          db.profiles.set(userId, profile);
          console.log(`🆕 Created profile: ${username} (${userId})`);
        } else {
          profile.is_online = true;
          profile.updated_at = new Date().toISOString();
          db.profiles.set(profile.id, profile);
          console.log(`🔑 Logged in: ${username} (${profile.id})`);
        }

        meta.userId = profile.id;
        meta.username = profile.username;

        ws.send(JSON.stringify({
          type: 'auth_success',
          session: {
            user: {
              id: profile.id,
              email: `${profile.username}@chess.com`,
              user_metadata: { username: profile.username },
            },
            access_token: 'mock_token_' + profile.id,
          },
          profile,
        }));

        // Notify lobby about changes
        syncLobby();
        break;
      }

      // 2. Heartbeat to maintain online status
      case 'heartbeat': {
        const { userId } = msg;
        const profile = db.profiles.get(userId);
        if (profile) {
          profile.is_online = true;
          profile.updated_at = new Date().toISOString();
          db.profiles.set(userId, profile);
          
          meta.userId = userId;
          meta.username = profile.username;
        }
        syncLobby();
        break;
      }

      // 3. Lobby Join / Leave Game Room
      case 'join_lobby': {
        meta.activeGameId = null;
        syncLobby();
        break;
      }

      case 'join_game': {
        const { gameId } = msg;
        meta.activeGameId = gameId;
        syncPresence(gameId);
        break;
      }

      // 4. Matchmaking Operations
      case 'create_challenge': {
        const { timeControl, opponentId, challengerId } = msg;
        const challengeId = 'ch_' + Math.random().toString(36).substring(2, 11);
        
        const challenge = {
          id: challengeId,
          challenger_id: challengerId,
          challenged_id: opponentId,
          time_control_mins: timeControl,
          status: 'pending',
          created_at: new Date().toISOString(),
        };

        db.challenges.set(challengeId, challenge);
        console.log(`⚔️ Challenge created: ${challengerId} -> ${opponentId || 'open'} (${challengeId})`);

        // Broadcast postgres change to mirror Supabase insert
        broadcast({
          type: 'db_change',
          table: 'challenges',
          event: 'INSERT',
          record: challenge,
        });

        syncLobby();
        break;
      }

      case 'cancel_challenge': {
        const { challengeId } = msg;
        const challenge = db.challenges.get(challengeId);
        if (challenge) {
          challenge.status = 'cancelled';
          db.challenges.set(challengeId, challenge);
          
          broadcast({
            type: 'db_change',
            table: 'challenges',
            event: 'UPDATE',
            record: challenge,
          });
          
          db.challenges.delete(challengeId);
        }
        syncLobby();
        break;
      }

      case 'decline_challenge': {
        const { challengeId } = msg;
        const challenge = db.challenges.get(challengeId);
        if (challenge) {
          challenge.status = 'declined';
          db.challenges.set(challengeId, challenge);
          
          broadcast({
            type: 'db_change',
            table: 'challenges',
            event: 'UPDATE',
            record: challenge,
          });

          db.challenges.delete(challengeId);
        }
        syncLobby();
        break;
      }

      case 'accept_challenge': {
        const { challengeId, userId } = msg;
        const challenge = db.challenges.get(challengeId);
        if (!challenge) return;

        // Assign colors
        const isChallengerWhite = Math.random() > 0.5;
        const white_player_id = isChallengerWhite ? challenge.challenger_id : userId;
        const black_player_id = isChallengerWhite ? userId : challenge.challenger_id;
        const timeLimitMs = challenge.time_control_mins * 60 * 1000;

        const game = {
          id: challengeId, // Game ID matches challenge ID
          white_player_id,
          black_player_id,
          time_control_mins: challenge.time_control_mins,
          fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          moves: [],
          white_time_left_ms: timeLimitMs,
          black_time_left_ms: timeLimitMs,
          last_move_at: new Date().toISOString(),
          turn: 'w',
          status: 'active',
          winner_id: null,
          created_at: new Date().toISOString(),
        };

        db.games.set(game.id, game);
        challenge.status = 'accepted';
        db.challenges.set(challengeId, challenge);

        console.log(`🎮 Game started: ${game.id} (${white_player_id} vs ${black_player_id})`);

        // Broadcast game insertion
        broadcast({
          type: 'db_change',
          table: 'games',
          event: 'INSERT',
          record: game,
        });

        // Broadcast challenge update
        broadcast({
          type: 'db_change',
          table: 'challenges',
          event: 'UPDATE',
          record: challenge,
        });

        syncLobby();
        break;
      }

      // 5. Game operations
      case 'update_game': {
        const { gameId, updates } = msg;
        const game = db.games.get(gameId);
        if (game) {
          const oldGame = { ...game };
          const updatedGame = {
            ...game,
            ...updates,
            updated_at: new Date().toISOString(),
          };

          db.games.set(gameId, updatedGame);

          // Broadcast update to everyone
          broadcast({
            type: 'db_change',
            table: 'games',
            event: 'UPDATE',
            record: updatedGame,
            old_record: oldGame,
          });
        }
        break;
      }

      case 'get_game': {
        const { gameId } = msg;
        const game = db.games.get(gameId);
        ws.send(JSON.stringify({
          type: 'game_data',
          game,
        }));
        break;
      }

      // 6. DB fetches
      case 'get_profile': {
        const { userId } = msg;
        const profile = db.profiles.get(userId);
        ws.send(JSON.stringify({
          type: 'profile_data',
          userId,
          profile,
        }));
        break;
      }

      case 'update_profile': {
        const { userId, updates } = msg;
        const profile = db.profiles.get(userId);
        if (profile) {
          const updated = { ...profile, ...updates, updated_at: new Date().toISOString() };
          db.profiles.set(userId, updated);
          
          broadcast({
            type: 'db_change',
            table: 'profiles',
            event: 'UPDATE',
            record: updated,
          });
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    console.log('🔌 Client disconnected');
    const meta = clients.get(ws);
    if (meta && meta.userId) {
      const profile = db.profiles.get(meta.userId);
      if (profile) {
        profile.is_online = false;
        profile.updated_at = new Date().toISOString();
        db.profiles.set(meta.userId, profile);
        console.log(`🔌 ${profile.username} marked offline`);
      }
      
      const gameId = meta.activeGameId;
      clients.delete(ws);
      
      // Update lobby list
      syncLobby();
      
      // If client was in a game room, update presence count for remaining player
      if (gameId) {
        syncPresence(gameId);
      }
    } else {
      clients.delete(ws);
    }
  });
});
