import React, { useState, useEffect } from 'react';
import { activeSupabase, isUsingMock } from '../supabase';
import type { Profile, Challenge, Game } from '../supabase';
import { User, Shield, Play, Plus, Clock, Users, LogOut, Check, X, Award } from 'lucide-react';

interface LobbyProps {
  currentUser: { id: string; username: string; rating: number } | null;
  setCurrentUser: (user: { id: string; username: string; rating: number } | null) => void;
  onEnterGame: (gameId: string) => void;
}

export const Lobby: React.FC<LobbyProps> = ({
  currentUser,
  setCurrentUser,
  onEnterGame,
}) => {
  const [usernameInput, setUsernameInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  
  const [onlinePlayers, setOnlinePlayers] = useState<Profile[]>([]);
  const [openChallenges, setOpenChallenges] = useState<Challenge[]>([]);
  const [incomingChallenge, setIncomingChallenge] = useState<Challenge | null>(null);
  const [outgoingChallenge, setOutgoingChallenge] = useState<Challenge | null>(null);

  // 1. Handle Login or Register (auto-create if username is new)
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim()) return;

    setLoading(true);
    setErrorMsg('');
    try {
      const email = `${usernameInput.trim().toLowerCase()}@chess.com`;
      const { data, error } = await activeSupabase.auth.signInWithPassword({
        email,
        password: 'password123', // Dummy password for simplicity
      });

      if (error) {
        // If login failed (username doesn't exist on real Supabase), try to sign up
        const signUpRes = await activeSupabase.auth.signUp({
          email,
          password: 'password123',
          options: {
            data: { username: usernameInput.trim() },
          },
        });

        if (signUpRes.error) {
          throw signUpRes.error;
        }

        // Successfully signed up, extract profile
        const user = signUpRes.data.user;
        if (user) {
          const profile: Profile = {
            id: user.id,
            username: usernameInput.trim(),
            rating: 1500,
            is_online: true,
            updated_at: new Date().toISOString(),
          };
          
          // Insert profile into database
          await activeSupabase.from('profiles').insert(profile);
          setCurrentUser({ id: profile.id, username: profile.username, rating: profile.rating });
        }
      } else if (data?.user) {
        // Fetch rating from profiles table
        const { data: profile } = await activeSupabase
          .from('profiles')
          .select('*')
          .eq('id', data.user.id)
          .single();

        if (profile) {
          // Update profile to set online
          await activeSupabase
            .from('profiles')
            .update({ is_online: true })
            .eq('id', profile.id);

          setCurrentUser({
            id: profile.id,
            username: profile.username,
            rating: profile.rating,
          });
        } else {
          // Profile didn't exist for some reason, create it
          const newProfile: Profile = {
            id: data.user.id,
            username: usernameInput.trim(),
            rating: 1500,
            is_online: true,
            updated_at: new Date().toISOString(),
          };
          await activeSupabase.from('profiles').insert(newProfile);
          setCurrentUser({ id: newProfile.id, username: newProfile.username, rating: newProfile.rating });
        }
      }
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await activeSupabase.auth.signOut();
      setCurrentUser(null);
    } catch (err) {
      console.error('Error signing out:', err);
    }
  };

  // 2. Fetch Initial Lobby State & Listen for Real-Time Updates
  useEffect(() => {
    if (!currentUser) return;

    // Set user online heartbeat loop
    const heartbeat = setInterval(async () => {
      await activeSupabase
        .from('profiles')
        .update({ is_online: true, updated_at: new Date().toISOString() })
        .eq('id', currentUser.id);
    }, 8000);

    // Initial fetch
    fetchLobbyData();

    // Subscribe to Profiles changes (to track online list)
    const profileChannel = activeSupabase
      .channel('lobby-profiles')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => fetchLobbyData()
      )
      .subscribe();

    // Subscribe to Challenges changes
    const challengeChannel = activeSupabase
      .channel('lobby-challenges')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'challenges' },
        (payload: any) => {
          const change = payload.new as Challenge;
          const old = payload.old as Challenge;
          const eventType = payload.eventType;

          if (eventType === 'INSERT') {
            // Check if this challenge is targeted at us
            if (change.challenged_id === currentUser.id && change.status === 'pending') {
              fetchSingleChallenge(change.id, 'incoming');
            }
            // Check if it's an open challenge
            else if (!change.challenged_id && change.status === 'pending') {
              fetchLobbyData();
            }
          } else if (eventType === 'UPDATE') {
            // If our outgoing challenge got accepted, enter game!
            if (change.challenger_id === currentUser.id) {
              if (change.status === 'accepted') {
                setOutgoingChallenge(null);
                onEnterGame(change.id);
              } else if (change.status === 'declined') {
                alert('Your challenge was declined.');
                setOutgoingChallenge(null);
              }
            }

            // If an incoming challenge was cancelled
            if (change.challenged_id === currentUser.id && change.status === 'cancelled') {
              setIncomingChallenge(null);
            }

            // General refresh of open challenges
            fetchLobbyData();
          } else if (eventType === 'DELETE') {
            // Clean up if a challenge is deleted
            if (old && incomingChallenge && incomingChallenge.id === old.id) {
              setIncomingChallenge(null);
            }
            if (old && outgoingChallenge && outgoingChallenge.id === old.id) {
              setOutgoingChallenge(null);
            }
            fetchLobbyData();
          }
        }
      )
      .subscribe();

    return () => {
      clearInterval(heartbeat);
      profileChannel.unsubscribe();
      challengeChannel.unsubscribe();
    };
  }, [currentUser]);

  const fetchLobbyData = async () => {
    if (!currentUser) return;
    try {
      // 1. Fetch online profiles
      const timeThreshold = new Date(Date.now() - 15000).toISOString();
      const { data: profiles } = await activeSupabase
        .from('profiles')
        .select('*');

      if (profiles) {
        // Filter players who have updated_at in the last 15 seconds, is_online = true, and are not current user
        const online = (profiles as Profile[]).filter(
          (p) => p.is_online && p.id !== currentUser.id && p.updated_at > timeThreshold
        );
        setOnlinePlayers(online);
      }

      // 2. Fetch pending open challenges
      const { data: challenges } = await activeSupabase
        .from('challenges')
        .select('*')
        .eq('status', 'pending');

      if (challenges) {
        // Filter for open challenges where challenger is not current user
        const open = (challenges as Challenge[]).filter(
          (c) => !c.challenged_id && c.challenger_id !== currentUser.id
        );

        // Populate challengers names manually to avoid relations query issues in mock/simple DB
        const allProfiles = (profiles || []) as Profile[];
        const populatedOpen = open.map((c) => ({
          ...c,
          challenger: allProfiles.find((p) => p.id === c.challenger_id),
        }));

        setOpenChallenges(populatedOpen);
      }
    } catch (err) {
      console.error('Error fetching lobby data:', err);
    }
  };

  const fetchSingleChallenge = async (challengeId: string, type: 'incoming' | 'outgoing') => {
    try {
      const { data: challenge } = await activeSupabase
        .from('challenges')
        .select('*')
        .eq('id', challengeId)
        .single();

      if (challenge) {
        const { data: challengerProfile } = await activeSupabase
          .from('profiles')
          .select('*')
          .eq('id', challenge.challenger_id)
          .single();

        const populated = {
          ...challenge,
          challenger: challengerProfile || undefined,
        };

        if (type === 'incoming') {
          setIncomingChallenge(populated);
        } else {
          setOutgoingChallenge(populated);
        }
      }
    } catch (err) {
      console.error('Error fetching single challenge:', err);
    }
  };

  // 3. Challenge Actions
  const createChallenge = async (timeControl: 3 | 5, opponentId: string | null = null) => {
    if (!currentUser) return;
    try {
      // Cancel previous pending challenges of ours to avoid cluttering
      if (outgoingChallenge) {
        await cancelChallenge();
      }

      const challengeData = {
        challenger_id: currentUser.id,
        challenged_id: opponentId,
        time_control_mins: timeControl,
        status: 'pending',
      };

      const { data, error } = await activeSupabase
        .from('challenges')
        .insert(challengeData);

      if (error) throw error;

      // Extract inserted challenge
      const newChallenge = Array.isArray(data) ? data[0] : data;
      if (newChallenge) {
        setOutgoingChallenge(newChallenge);
      } else {
        // If data returns null (which can happen on some supabase configurations), fetch it back
        const { data: mine } = await activeSupabase
          .from('challenges')
          .select('*')
          .eq('challenger_id', currentUser.id)
          .eq('status', 'pending');
        if (mine && mine.length > 0) {
          setOutgoingChallenge(mine[0]);
        }
      }
    } catch (err) {
      console.error('Error creating challenge:', err);
    }
  };

  const cancelChallenge = async () => {
    if (!outgoingChallenge) return;
    try {
      await activeSupabase
        .from('challenges')
        .update({ status: 'cancelled' })
        .eq('id', outgoingChallenge.id);

      // Delete it to keep challenges table lightweight
      await activeSupabase.from('challenges').delete().eq('id', outgoingChallenge.id);
      setOutgoingChallenge(null);
    } catch (err) {
      console.error('Error cancelling challenge:', err);
    }
  };

  const acceptChallenge = async (challenge: Challenge) => {
    if (!currentUser) return;
    try {
      // 1. Assign colors randomly
      const isChallengerWhite = Math.random() > 0.5;
      const white_player_id = isChallengerWhite ? challenge.challenger_id : currentUser.id;
      const black_player_id = isChallengerWhite ? currentUser.id : challenge.challenger_id;

      const timeLimitMs = challenge.time_control_mins * 60 * 1000;

      // 2. Create the Game row. Note that we make game.id === challenge.id so both players know where to go immediately!
      const gameData: Game = {
        id: challenge.id,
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

      const { error: gameError } = await activeSupabase.from('games').insert(gameData);
      if (gameError) throw gameError;

      // 3. Mark the challenge as accepted
      await activeSupabase
        .from('challenges')
        .update({ status: 'accepted' })
        .eq('id', challenge.id);

      setIncomingChallenge(null);
      // 4. Enter the game room
      onEnterGame(challenge.id);
    } catch (err) {
      console.error('Error accepting challenge:', err);
    }
  };

  const declineChallenge = async (challenge: Challenge) => {
    try {
      await activeSupabase
        .from('challenges')
        .update({ status: 'declined' })
        .eq('id', challenge.id);

      // Delete the challenge row to keep database clean
      await activeSupabase.from('challenges').delete().eq('id', challenge.id);
      setIncomingChallenge(null);
    } catch (err) {
      console.error('Error declining challenge:', err);
    }
  };

  // --- Login Render ---
  if (!currentUser) {
    return (
      <div
        className="animate-fade-in"
        style={{
          display: 'flex',
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
        }}
      >
        <div
          className="card"
          style={{
            width: '100%',
            maxWidth: '420px',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '64px',
              height: '64px',
              borderRadius: '50%',
              backgroundColor: 'var(--bg-tertiary)',
              marginBottom: '16px',
            }}
          >
            <Shield size={32} color="var(--accent)" />
          </div>
          
          <h2 style={{ fontSize: '1.8rem', color: 'var(--text-bright)', marginBottom: '8px' }}>
            Chess Portal
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginBottom: '24px' }}>
            A premium real-time Chess lobby and game room. Enter a username to begin playing.
          </p>

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ textAlign: 'left' }}>
              <label
                htmlFor="username"
                style={{
                  display: 'block',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  color: 'var(--text-bright)',
                  marginBottom: '6px',
                }}
              >
                Username
              </label>
              <div style={{ position: 'relative' }}>
                <span
                  style={{
                    position: 'absolute',
                    left: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <User size={18} />
                </span>
                <input
                  id="username"
                  type="text"
                  placeholder="e.g. Magnussen"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  disabled={loading}
                  required
                  style={{
                    width: '100%',
                    padding: '12px 12px 12px 38px',
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    color: 'var(--text-bright)',
                    fontSize: '1rem',
                    outline: 'none',
                    transition: 'border-color 0.2s',
                  }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = 'var(--accent)')}
                  onBlur={(e) => (e.currentTarget.style.borderColor = 'var(--border-color)')}
                />
              </div>
            </div>

            {errorMsg && (
              <div
                style={{
                  color: 'var(--danger)',
                  fontSize: '0.9rem',
                  backgroundColor: 'rgba(178, 58, 58, 0.1)',
                  padding: '10px',
                  borderRadius: '4px',
                  border: '1px solid rgba(178, 58, 58, 0.2)',
                }}
              >
                {errorMsg}
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={loading} style={{ padding: '12px' }}>
              {loading ? 'Entering...' : 'Enter Lobby'}
            </button>
          </form>

          {isUsingMock && (
            <div
              style={{
                marginTop: '20px',
                paddingTop: '16px',
                borderTop: '1px solid var(--border-color)',
                fontSize: '0.8rem',
                color: 'var(--text-muted)',
                lineHeight: '1.4',
              }}
            >
              🚀 <strong>Simulated Mode Active</strong>: Open a second browser tab/window to register another player and start a match immediately!
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- Lobby Render ---
  return (
    <div
      className="animate-fade-in"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '24px',
        width: '100%',
        maxWidth: '1200px',
        margin: '0 auto',
        padding: '24px',
      }}
    >
      {/* Header Panel */}
      <div
        className="card"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '16px 24px',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Shield size={28} color="var(--accent)" />
          <h1 style={{ fontSize: '1.5rem', margin: 0, fontWeight: 700, color: 'var(--text-bright)' }}>
            Chess Portal Lobby
          </h1>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              backgroundColor: 'var(--bg-primary)',
              padding: '6px 12px',
              borderRadius: '20px',
              border: '1px solid var(--border-color)',
            }}
          >
            <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#22c55e' }} />
            <span style={{ fontWeight: 600, color: 'var(--text-bright)', fontSize: '0.9rem' }}>
              {currentUser.username}
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '2px',
                color: 'var(--warning)',
                fontSize: '0.85rem',
                fontWeight: 600,
                borderLeft: '1px solid var(--border-color)',
                paddingLeft: '8px',
              }}
            >
              <Award size={14} />
              {currentUser.rating}
            </span>
          </div>

          <button onClick={handleLogout} className="btn btn-secondary" style={{ padding: '6px 12px' }}>
            <LogOut size={16} />
            Logout
          </button>
        </div>
      </div>

      {/* Main Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '24px',
        }}
      >
        {/* Column 1: Play / Quick Pairing */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <h2
            style={{
              fontSize: '1.2rem',
              color: 'var(--text-bright)',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Clock size={18} color="var(--accent)" />
            Create Challenge
          </h2>

          <p style={{ fontSize: '0.9rem', color: 'var(--text-muted)', margin: 0 }}>
            Create an open challenge that any player in the lobby can join.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <button
              onClick={() => createChallenge(3)}
              className="btn btn-primary"
              disabled={outgoingChallenge !== null}
              style={{ flexDirection: 'column', padding: '16px', gap: '4px' }}
            >
              <Play size={20} />
              <span style={{ fontWeight: 600 }}>3 min</span>
              <span style={{ fontSize: '0.75rem', opacity: 0.8 }}>Blitz</span>
            </button>

            <button
              onClick={() => createChallenge(5)}
              className="btn btn-primary"
              disabled={outgoingChallenge !== null}
              style={{ flexDirection: 'column', padding: '16px', gap: '4px' }}
            >
              <Play size={20} />
              <span style={{ fontWeight: 600 }}>5 min</span>
              <span style={{ fontSize: '0.75rem', opacity: 0.8 }}>Blitz</span>
            </button>
          </div>

          {outgoingChallenge && (
            <div
              style={{
                backgroundColor: 'var(--bg-primary)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '16px',
                textAlign: 'center',
                animation: 'fadeIn 0.2s ease-out',
              }}
            >
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  color: 'var(--warning)',
                  fontSize: '0.9rem',
                  marginBottom: '12px',
                  fontWeight: 500,
                }}
              >
                <div
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: 'var(--warning)',
                    animation: 'pulseCheck 1.5s infinite',
                  }}
                />
                Waiting for opponent...
              </div>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
                Type: {outgoingChallenge.challenged_id ? 'Direct' : 'Open'} Challenge (
                {outgoingChallenge.time_control_mins}m)
              </p>
              <button onClick={cancelChallenge} className="btn btn-danger" style={{ width: '100%', padding: '8px' }}>
                Cancel Challenge
              </button>
            </div>
          )}
        </div>

        {/* Column 2: Open Challenges / Lobby */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <h2
            style={{
              fontSize: '1.2rem',
              color: 'var(--text-bright)',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Plus size={18} color="var(--accent)" />
            Open Challenges ({openChallenges.length})
          </h2>

          <div
            style={{
              flex: 1,
              minHeight: '200px',
              maxHeight: '300px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {openChallenges.length === 0 ? (
              <div
                style={{
                  display: 'flex',
                  flex: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--text-muted)',
                  fontSize: '0.9rem',
                  textAlign: 'center',
                  padding: '20px',
                  backgroundColor: 'var(--bg-primary)',
                  borderRadius: '6px',
                  border: '1px dashed var(--border-color)',
                }}
              >
                No open challenges active.
                <br />
                Create one above to start playing!
              </div>
            ) : (
              openChallenges.map((ch) => (
                <div
                  key={ch.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    backgroundColor: 'var(--bg-primary)',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, color: 'var(--text-bright)', fontSize: '0.95rem' }}>
                      {ch.challenger?.username || 'Guest'}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '4px' }}>
                      <span
                        style={{
                          color: 'var(--warning)',
                          fontSize: '0.8rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '2px',
                        }}
                      >
                        <Award size={12} />
                        {ch.challenger?.rating || 1500}
                      </span>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        🕒 {ch.time_control_mins} min
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => acceptChallenge(ch)}
                    className="btn btn-success"
                    style={{ padding: '6px 12px', fontSize: '0.85rem' }}
                  >
                    Play
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Column 3: Online Players */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <h2
            style={{
              fontSize: '1.2rem',
              color: 'var(--text-bright)',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '12px',
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <Users size={18} color="var(--accent)" />
            Online Players ({onlinePlayers.length})
          </h2>

          <div
            style={{
              flex: 1,
              minHeight: '200px',
              maxHeight: '300px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {onlinePlayers.length === 0 ? (
              <div
                style={{
                  display: 'flex',
                  flex: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--text-muted)',
                  fontSize: '0.9rem',
                  textAlign: 'center',
                  padding: '20px',
                  backgroundColor: 'var(--bg-primary)',
                  borderRadius: '6px',
                  border: '1px dashed var(--border-color)',
                }}
              >
                No other players online.
                <br />
                Open another tab to join.
              </div>
            ) : (
              onlinePlayers.map((player) => (
                <div
                  key={player.id}
                  style={{
                    padding: '12px',
                    backgroundColor: 'var(--bg-primary)',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifySelf: 'space-between', width: '100%' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
                      <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#22c55e' }} />
                      <span style={{ fontWeight: 600, color: 'var(--text-bright)', fontSize: '0.95rem' }}>
                        {player.username}
                      </span>
                    </div>

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '2px',
                        color: 'var(--warning)',
                        fontSize: '0.8rem',
                        fontWeight: 500,
                      }}
                    >
                      <Award size={12} />
                      {player.rating}
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={() => createChallenge(3, player.id)}
                      disabled={outgoingChallenge !== null}
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '6px 8px', fontSize: '0.75rem' }}
                    >
                      Challenge 3m
                    </button>
                    <button
                      onClick={() => createChallenge(5, player.id)}
                      disabled={outgoingChallenge !== null}
                      className="btn btn-secondary"
                      style={{ flex: 1, padding: '6px 8px', fontSize: '0.75rem' }}
                    >
                      Challenge 5m
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Floating Incoming Challenge Modal Overlay */}
      {incomingChallenge && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            width: '320px',
            zIndex: 100,
            boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
            border: '2px solid var(--accent)',
            animation: 'slideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards',
          }}
          className="card"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h4 style={{ margin: 0, color: 'var(--text-bright)', fontSize: '1rem', fontWeight: 600 }}>
              ⚔️ Incoming Challenge!
            </h4>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-muted)' }}>
              <strong>{incomingChallenge.challenger?.username || 'Guest'}</strong> (
              {incomingChallenge.challenger?.rating || 1500}) has challenged you to a{' '}
              <strong>{incomingChallenge.time_control_mins} min</strong> Chess game.
            </p>
            <div style={{ display: 'flex', gap: '12px', marginTop: '4px' }}>
              <button
                onClick={() => acceptChallenge(incomingChallenge)}
                className="btn btn-success"
                style={{ flex: 1, padding: '8px', fontSize: '0.85rem' }}
              >
                <Check size={16} />
                Accept
              </button>
              <button
                onClick={() => declineChallenge(incomingChallenge)}
                className="btn btn-danger"
                style={{ flex: 1, padding: '8px', fontSize: '0.85rem' }}
              >
                <X size={16} />
                Decline
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Lobby;
