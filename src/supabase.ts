import { createClient } from '@supabase/supabase-js';

// Read configuration from environment variables
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isUsingMock = !supabaseUrl || !supabaseAnonKey;

// Types for Database
export interface Profile {
  id: string;
  username: string;
  rating: number;
  is_online: boolean;
  updated_at: string;
}

export interface Challenge {
  id: string;
  challenger_id: string;
  challenged_id: string | null;
  time_control_mins: 3 | 5;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  created_at: string;
  challenger?: Profile;
  challenged?: Profile;
}

export interface Game {
  id: string;
  white_player_id: string;
  black_player_id: string;
  time_control_mins: 3 | 5;
  fen: string;
  moves: string[];
  white_time_left_ms: number;
  black_time_left_ms: number;
  last_move_at: string;
  turn: 'w' | 'b';
  status:
    | 'active'
    | 'resigned'
    | 'draw_offered_w'
    | 'draw_offered_b'
    | 'draw'
    | 'timeout_w'
    | 'timeout_b'
    | 'disconnected_loss_w'
    | 'disconnected_loss_b'
    | 'checkmate_w'
    | 'checkmate_b'
    | 'stalemate'
    | 'draw_agreement';
  winner_id: string | null;
  created_at: string;
}

// -------------------------------------------------------------
// Real Supabase Client Instance (if variables exist)
// -------------------------------------------------------------
export const supabase = !isUsingMock
  ? createClient(supabaseUrl, supabaseAnonKey)
  : (null as any);

// -------------------------------------------------------------
// Central WebSocket Database & Real-Time Sync Client
// -------------------------------------------------------------
class MockSupabaseClient {
  private ws: WebSocket | null = null;
  private authListeners: ((event: string, session: any) => void)[] = [];
  private dbListeners: { table: string; callback: (payload: any) => void }[] = [];
  private presenceCallbacks: { [gameId: string]: (payload: any) => void } = {};
  
  // Pending RPC resolvers (for async select queries)
  private pendingResolvers = new Map<string, (data: any) => void>();

  // Cached lobby records
  private onlinePlayers: Profile[] = [];
  private openChallenges: Challenge[] = [];

  private SESSION_KEY = 'sb_mock_session';
  private messageQueue: any[] = [];

  constructor() {
    this.connect();
  }

  private connect() {
    if (typeof window === 'undefined') return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.hostname;
    const url = `${protocol}//${host}:5174`;

    console.log(`🔌 Connecting to Central WebSocket Server at ${url}`);
    
    try {
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.onopen = () => {
        console.log('✅ Connected to Central WebSocket Server');
        
        // Authenticate immediately if session already exists
        const sessionStr = localStorage.getItem(this.SESSION_KEY);
        if (sessionStr) {
          const session = JSON.parse(sessionStr);
          this.send({
            type: 'auth',
            username: session.user.user_metadata.username,
            userId: session.user.id,
          });
        }

        // Flush queued messages
        while (this.messageQueue.length > 0) {
          const msg = this.messageQueue.shift();
          this.send(msg);
        }
      };

      socket.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (e) {
          return;
        }

        switch (msg.type) {
          case 'auth_success': {
            localStorage.setItem(this.SESSION_KEY, JSON.stringify(msg.session));
            this.triggerAuthChange('SIGNED_IN', msg.session);
            
            const resolver = this.pendingResolvers.get('auth');
            if (resolver) {
              resolver({ session: msg.session, error: null });
              this.pendingResolvers.delete('auth');
            }
            break;
          }

          case 'lobby_update': {
            this.onlinePlayers = msg.onlinePlayers;
            this.openChallenges = msg.openChallenges;

            // Trigger dummy postgres updates to force components to refresh
            this.triggerDbListeners('profiles', { eventType: 'UPDATE', new: null });
            this.triggerDbListeners('challenges', { eventType: 'UPDATE', new: null });
            break;
          }

          case 'db_change': {
            this.triggerDbListeners(msg.table, {
              eventType: msg.event,
              new: msg.record,
              old: msg.old_record,
            });
            break;
          }

          case 'presence_sync': {
            const cb = this.presenceCallbacks[msg.gameId];
            if (cb) {
              const presenceMap: { [key: string]: any[] } = {};
              msg.onlineUserIds.forEach((uid: string) => {
                presenceMap[uid] = [{ presence_ref: 'ref_' + uid }];
              });
              cb(presenceMap);
            }
            break;
          }

          case 'game_data': {
            const resolver = this.pendingResolvers.get(`game_${msg.game?.id}`);
            if (resolver) {
              resolver(msg.game);
              this.pendingResolvers.delete(`game_${msg.game?.id}`);
            }
            break;
          }

          case 'profile_data': {
            const resolver = this.pendingResolvers.get(`profile_${msg.userId}`);
            if (resolver) {
              resolver(msg.profile);
              this.pendingResolvers.delete(`profile_${msg.userId}`);
            }
            break;
          }
        }
      };

      socket.onclose = () => {
        console.warn('❌ Disconnected from Central WebSocket Server. Reconnecting in 3 seconds...');
        setTimeout(() => this.connect(), 3000);
      };
    } catch (err) {
      console.error('Failed to create WebSocket:', err);
      setTimeout(() => this.connect(), 3000);
    }
  }

  private send(data: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    } else {
      this.messageQueue.push(data);
    }
  }

  private triggerAuthChange(event: string, session: any) {
    this.authListeners.forEach((cb) => cb(event, session));
  }

  private triggerDbListeners(table: string, payload: any) {
    this.dbListeners.forEach((listener) => {
      if (listener.table === table) {
        listener.callback(payload);
      }
    });
  }

  // --- Auth Simulation ---
  public auth = {
    signUp: async ({ email, options }: any) => {
      const username = options?.data?.username || email.split('@')[0];
      return new Promise((resolve) => {
        this.pendingResolvers.set('auth', resolve);
        this.send({
          type: 'auth',
          username,
        });
      });
    },

    signInWithPassword: async ({ email }: any) => {
      const username = email.split('@')[0];
      return new Promise((resolve) => {
        this.pendingResolvers.set('auth', resolve);
        this.send({
          type: 'auth',
          username,
        });
      });
    },

    signOut: async () => {
      const sessionStr = localStorage.getItem(this.SESSION_KEY);
      if (sessionStr) {
        const session = JSON.parse(sessionStr);
        this.send({
          type: 'update_profile',
          userId: session.user.id,
          updates: { is_online: false },
        });
      }
      localStorage.removeItem(this.SESSION_KEY);
      this.triggerAuthChange('SIGNED_OUT', null);
      return { error: null };
    },

    getSession: async () => {
      const val = localStorage.getItem(this.SESSION_KEY);
      return { data: { session: val ? JSON.parse(val) : null }, error: null };
    },

    onAuthStateChange: (cb: (event: string, session: any) => void) => {
      this.authListeners.push(cb);
      
      const val = localStorage.getItem(this.SESSION_KEY);
      if (val) {
        cb('SIGNED_IN', JSON.parse(val));
      } else {
        cb('INITIAL_SESSION', null);
      }
      
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              this.authListeners = this.authListeners.filter((l) => l !== cb);
            },
          },
        },
      };
    },
  };

  // --- Database Simulation ---
  public from(table: string) {
    const self = this;
    let eqVal = '';

    const builder = {
      select: (_selectQuery: string = '*') => {
        const queryHelper = {
          eq: (_field: string, value: any) => {
            eqVal = value;
            return queryHelper;
          },
          or: (_orQuery: string) => {
            // Parser for combined queries
            return queryHelper;
          },
          single: async () => {
            if (table === 'profiles') {
              return new Promise((resolve) => {
                const resolverId = `profile_${eqVal}`;
                self.pendingResolvers.set(resolverId, (profile) => {
                  resolve({ data: profile, error: profile ? null : { message: 'Not found' } });
                });
                self.send({ type: 'get_profile', userId: eqVal });
              });
            } else if (table === 'games') {
              return new Promise((resolve) => {
                const resolverId = `game_${eqVal}`;
                self.pendingResolvers.set(resolverId, (game) => {
                  resolve({ data: game, error: game ? null : { message: 'Not found' } });
                });
                self.send({ type: 'get_game', gameId: eqVal });
              });
            }
            return { data: null, error: { message: 'Not supported' } };
          },
          then: async (resolve: any) => {
            if (table === 'profiles') {
              // Return online players
              resolve({ data: self.onlinePlayers, error: null });
            } else if (table === 'challenges') {
              // Return pending open challenges
              resolve({ data: self.openChallenges, error: null });
            } else {
              resolve({ data: [], error: null });
            }
          },
        };
        return queryHelper;
      },

      insert: async (records: any | any[]) => {
        const arr = Array.isArray(records) ? records : [records];
        
        if (table === 'challenges') {
          const ch = arr[0];
          self.send({
            type: 'create_challenge',
            timeControl: ch.time_control_mins,
            opponentId: ch.challenged_id,
            challengerId: ch.challenger_id,
          });
        }
        return { data: arr[0], error: null };
      },

      update: (updates: any) => {
        return {
          eq: (_field: string, value: any) => {
            if (table === 'profiles') {
              self.send({
                type: 'update_profile',
                userId: value,
                updates,
              });
            } else if (table === 'challenges') {
              if (updates.status === 'accepted') {
                let currentUserId = '';
                const sessionStr = localStorage.getItem(self.SESSION_KEY);
                if (sessionStr) {
                  try {
                    currentUserId = JSON.parse(sessionStr).user?.id || '';
                  } catch (e) {
                    console.error('Failed to parse session key for accept_challenge:', e);
                  }
                }
                self.send({
                  type: 'accept_challenge',
                  challengeId: value,
                  userId: currentUserId,
                });
              } else if (updates.status === 'declined') {
                self.send({
                  type: 'decline_challenge',
                  challengeId: value,
                });
              } else if (updates.status === 'cancelled') {
                self.send({
                  type: 'cancel_challenge',
                  challengeId: value,
                });
              }
            } else if (table === 'games') {
              self.send({
                type: 'update_game',
                gameId: value,
                updates,
              });
            }

            return {
              then: async (resolve: any) => {
                resolve({ data: updates, error: null });
              },
            };
          },
        };
      },

      delete: () => {
        return {
          eq: (_field: string, _value: any) => {
            // Delete calls are implicitly handled by status updates (cancelled/declined) on server
            return {
              then: async (resolve: any) => {
                resolve({ data: null, error: null });
              },
            };
          },
        };
      },
    };

    return builder;
  }

  // --- Realtime Simulation ---
  public channel(channelName: string) {
    const self = this;
    
    const chan = {
      on: (type: string, filter: any, callback: (payload: any) => void) => {
        if (type === 'postgres_changes') {
          const table = filter.table;
          const wrappedCallback = (payload: any) => {
            if (filter.filter) {
              const [field, , val] = filter.filter.split('=eq.');
              if (payload.new && payload.new[field] !== val) {
                return;
              }
            }
            callback(payload);
          };
          self.dbListeners.push({ table, callback: wrappedCallback });
        } else if (type === 'presence') {
          if (filter.event === 'sync') {
            const gameId = channelName.replace('game-presence-', '');
            self.presenceCallbacks[gameId] = callback;
          }
        }
        return chan;
      },

      track: (_state: any) => {
        // Send join presence signal
        const gameId = channelName.replace('game-presence-', '');
        self.send({
          type: 'join_game',
          gameId,
        });
        return chan;
      },

      untrack: () => {
        // Notify lobby return
        self.send({
          type: 'join_lobby',
        });
        return Promise.resolve();
      },

      subscribe: (cb?: (status: string) => void) => {
        if (cb) cb('SUBSCRIBED');
        
        // Notify server that we are listening to this game/lobby
        if (channelName.startsWith('game-presence-')) {
          const gameId = channelName.replace('game-presence-', '');
          self.send({
            type: 'join_game',
            gameId,
          });
        } else if (channelName === 'lobby-profiles' || channelName === 'lobby-challenges') {
          self.send({
            type: 'join_lobby',
          });
        }
        return chan;
      },

      unsubscribe: () => {
        // Clean up listeners
        if (channelName.startsWith('game-presence-')) {
          const gameId = channelName.replace('game-presence-', '');
          delete self.presenceCallbacks[gameId];
        }
        self.send({
          type: 'join_lobby',
        });
      },
    };

    return chan;
  }
}

// Export active client instances
export const mockSupabase = new MockSupabaseClient();
export const activeSupabase = isUsingMock ? (mockSupabase as any) : supabase;
export default activeSupabase;
