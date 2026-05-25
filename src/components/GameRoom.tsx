import React, { useState, useEffect, useRef } from 'react';
import { activeSupabase } from '../supabase';
import type { Profile, Game } from '../supabase';
import ChessBoard from './ChessBoard';
import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import { Flag, HelpCircle, LogOut, WifiOff, Award, Clock } from 'lucide-react';

interface GameRoomProps {
  gameId: string;
  currentUser: { id: string; username: string; rating: number };
  onLeaveGame: () => void;
}

export const GameRoom: React.FC<GameRoomProps> = ({
  gameId,
  currentUser,
  onLeaveGame,
}) => {
  const [game, setGame] = useState<Game | null>(null);
  const [whiteProfile, setWhiteProfile] = useState<Profile | null>(null);
  const [blackProfile, setBlackProfile] = useState<Profile | null>(null);
  
  // local clock countdown states
  const [whiteTime, setWhiteTime] = useState<number>(0);
  const [blackTime, setBlackTime] = useState<number>(0);
  
  // Connection / Presence states
  const [isWhiteOnline, setIsWhiteOnline] = useState<boolean>(true);
  const [isBlackOnline, setIsBlackOnline] = useState<boolean>(true);
  const [disconnectCountdown, setDisconnectCountdown] = useState<number | null>(null);
  const disconnectTimerRef = useRef<any>(null);
  
  // Elo rating process flag to prevent double rating adjustments
  const [ratingProcessed, setRatingProcessed] = useState<boolean>(false);
  const [ratingDiff, setRatingDiff] = useState<{ white: number; black: number } | null>(null);

  const localChessRef = useRef<Chess>(new Chess());
  const timerIntervalRef = useRef<any>(null);

  const myRole = game
    ? currentUser.id === game.white_player_id
      ? 'white'
      : currentUser.id === game.black_player_id
      ? 'black'
      : 'spectator'
    : 'spectator';

  const opponentId = game
    ? myRole === 'white'
      ? game.black_player_id
      : game.white_player_id
    : null;

  // 1. Subscribe to Game changes and Profiles
  useEffect(() => {
    fetchGameAndProfiles();

    // Subscribe to Postgres changes on this specific game
    const gameChannel = activeSupabase
      .channel(`game-room-${gameId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` },
        (payload: any) => {
          const updatedGame = payload.new as Game;
          setGame(updatedGame);
        }
      )
      .subscribe();

    // Subscribe to presence in this game room
    const presenceChannel = activeSupabase.channel(`game-presence-${gameId}`);
    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.presenceState();
        const onlineIds = Object.keys(state);

        if (game) {
          const whitePresent = onlineIds.includes(game.white_player_id);
          const blackPresent = onlineIds.includes(game.black_player_id);
          setIsWhiteOnline(whitePresent);
          setIsBlackOnline(blackPresent);
        }
      })
      .track({ userId: currentUser.id, username: currentUser.username })
      .subscribe();

    return () => {
      gameChannel.unsubscribe();
      presenceChannel.unsubscribe();
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      if (disconnectTimerRef.current) clearInterval(disconnectTimerRef.current);
    };
  }, [gameId]);

  // Sync game and profiles when game state is fetched/updated
  useEffect(() => {
    if (!game) return;

    // Load chess state
    localChessRef.current = new Chess(game.fen);
    
    // Set base times
    setWhiteTime(game.white_time_left_ms);
    setBlackTime(game.black_time_left_ms);

    // Load profiles if not loaded
    if (!whiteProfile || !blackProfile) {
      fetchProfiles(game.white_player_id, game.black_player_id);
    }

    // Handle clocks countdown
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    if (game.status === 'active') {
      timerIntervalRef.current = setInterval(updateActiveClocks, 100);
    }

    // Handle rating updates if game is completed
    if (game.status !== 'active') {
      processRatingAdjustment();
    }
  }, [game]);

  // 2. Disconnection countdown logic
  useEffect(() => {
    if (!game || game.status !== 'active') {
      if (disconnectTimerRef.current) {
        clearInterval(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
      }
      setDisconnectCountdown(null);
      return;
    }

    const opponentOnline = myRole === 'white' ? isBlackOnline : isWhiteOnline;

    if (!opponentOnline && myRole !== 'spectator') {
      // Opponent disconnected! Start 30s countdown
      if (disconnectCountdown === null) {
        setDisconnectCountdown(30);
        disconnectTimerRef.current = setInterval(() => {
          setDisconnectCountdown((prev) => {
            if (prev === null) return null;
            if (prev <= 1) {
              clearInterval(disconnectTimerRef.current);
              disconnectTimerRef.current = null;
              claimDisconnectVictory();
              return 0;
            }
            return prev - 1;
          });
        }, 1000);
      }
    } else {
      // Opponent reconnected
      if (disconnectTimerRef.current) {
        clearInterval(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
      }
      setDisconnectCountdown(null);
    }
  }, [isWhiteOnline, isBlackOnline, game?.status]);

  const fetchGameAndProfiles = async () => {
    try {
      const { data: gameData } = await activeSupabase
        .from('games')
        .select('*')
        .eq('id', gameId)
        .single();

      if (gameData) {
        setGame(gameData);
        fetchProfiles(gameData.white_player_id, gameData.black_player_id);
      }
    } catch (err) {
      console.error('Error fetching game details:', err);
    }
  };

  const fetchProfiles = async (whiteId: string, blackId: string) => {
    try {
      const [whiteRes, blackRes] = await Promise.all([
        activeSupabase.from('profiles').select('*').eq('id', whiteId).single(),
        activeSupabase.from('profiles').select('*').eq('id', blackId).single()
      ]);

      const white = whiteRes?.data;
      const black = blackRes?.data;

      setWhiteProfile(white || {
        id: whiteId,
        username: whiteId === currentUser.id ? currentUser.username : 'White Player',
        rating: 1500,
        is_online: true,
        updated_at: new Date().toISOString()
      });

      setBlackProfile(black || {
        id: blackId,
        username: blackId === currentUser.id ? currentUser.username : 'Black Player',
        rating: 1500,
        is_online: true,
        updated_at: new Date().toISOString()
      });
    } catch (err) {
      console.error('Error fetching game profiles, using fallbacks:', err);
      setWhiteProfile({
        id: whiteId,
        username: whiteId === currentUser.id ? currentUser.username : 'White Player',
        rating: 1500,
        is_online: true,
        updated_at: new Date().toISOString()
      });
      setBlackProfile({
        id: blackId,
        username: blackId === currentUser.id ? currentUser.username : 'Black Player',
        rating: 1500,
        is_online: true,
        updated_at: new Date().toISOString()
      });
    }
  };

  // 3. Local Clocks Calculations
  const updateActiveClocks = () => {
    if (!game || game.status !== 'active') return;

    const lastMoveTime = new Date(game.last_move_at).getTime();
    const elapsedMs = Date.now() - lastMoveTime;

    if (game.turn === 'w') {
      const remaining = Math.max(0, game.white_time_left_ms - elapsedMs);
      setWhiteTime(remaining);
      setBlackTime(game.black_time_left_ms); // paused

      // Auto-trigger timeout victory/loss
      if (remaining <= 0) {
        handleTimeout('w');
      }
    } else {
      const remaining = Math.max(0, game.black_time_left_ms - elapsedMs);
      setBlackTime(remaining);
      setWhiteTime(game.white_time_left_ms); // paused

      if (remaining <= 0) {
        handleTimeout('b');
      }
    }
  };

  const handleTimeout = async (timedOutColor: 'w' | 'b') => {
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    if (!game || game.status !== 'active') return;

    // Only one player claims the write to avoid double updates
    const amWhiteAndBlackTimedOut = myRole === 'white' && timedOutColor === 'b';
    const amBlackAndWhiteTimedOut = myRole === 'black' && timedOutColor === 'w';
    const amTimedOutMyself = (myRole === 'white' && timedOutColor === 'w') || (myRole === 'black' && timedOutColor === 'b');

    if (amWhiteAndBlackTimedOut || amBlackAndWhiteTimedOut || amTimedOutMyself) {
      const winnerId = timedOutColor === 'w' ? game.black_player_id : game.white_player_id;
      const finalStatus = timedOutColor === 'w' ? 'timeout_w' : 'timeout_b';

      try {
        await activeSupabase
          .from('games')
          .update({
            status: finalStatus,
            winner_id: winnerId,
            white_time_left_ms: timedOutColor === 'w' ? 0 : game.white_time_left_ms,
            black_time_left_ms: timedOutColor === 'b' ? 0 : game.black_time_left_ms,
          })
          .eq('id', game.id);
      } catch (err) {
        console.error('Error recording timeout victory:', err);
      }
    }
  };

  const claimDisconnectVictory = async () => {
    if (!game || game.status !== 'active') return;
    try {
      const isOpponentWhite = opponentId === game.white_player_id;
      const finalStatus = isOpponentWhite ? 'disconnected_loss_w' : 'disconnected_loss_b';

      await activeSupabase
        .from('games')
        .update({
          status: finalStatus,
          winner_id: currentUser.id,
        })
        .eq('id', game.id);
    } catch (err) {
      console.error('Error claiming disconnection victory:', err);
    }
  };

  // 4. Game moves handling
  const handleMove = async (move: { from: string; to: string; promotion?: string }) => {
    if (!game || game.status !== 'active') return;
    if (myRole === 'spectator') return;

    // Double check turn
    const isMyTurn = (game.turn === 'w' && myRole === 'white') || (game.turn === 'b' && myRole === 'black');
    if (!isMyTurn) return;

    try {
      const chess = localChessRef.current;
      const testChess = new Chess(chess.fen());
      
      // Attempt to play move locally first
      const executedMove = testChess.move({
        from: move.from as Square,
        to: move.to as Square,
        promotion: move.promotion,
      });

      if (!executedMove) return;

      // Move validated, calculate remaining time
      const lastMoveTime = new Date(game.last_move_at).getTime();
      const now = Date.now();
      const elapsedMs = now - lastMoveTime;

      let whiteTimeLeft = game.white_time_left_ms;
      let blackTimeLeft = game.black_time_left_ms;

      if (game.turn === 'w') {
        whiteTimeLeft = Math.max(0, game.white_time_left_ms - elapsedMs);
      } else {
        blackTimeLeft = Math.max(0, game.black_time_left_ms - elapsedMs);
      }

      // Check for checkmate or draw
      let finalStatus = 'active';
      let winnerId = null;

      if (testChess.isCheckmate()) {
        finalStatus = game.turn === 'w' ? 'checkmate_w' : 'checkmate_b';
        winnerId = currentUser.id; // The person who just moved wins
      } else if (testChess.isDraw()) {
        if (testChess.isStalemate()) finalStatus = 'stalemate';
        else finalStatus = 'draw_agreement'; // generic draw
      }

      // Update DB
      const nextTurn = game.turn === 'w' ? 'b' : 'w';
      const updatedMoves = [...game.moves, executedMove.san];

      await activeSupabase
        .from('games')
        .update({
          fen: testChess.fen(),
          moves: updatedMoves,
          turn: nextTurn,
          white_time_left_ms: whiteTimeLeft,
          black_time_left_ms: blackTimeLeft,
          last_move_at: new Date(now).toISOString(),
          status: finalStatus,
          winner_id: winnerId,
        })
        .eq('id', game.id);
    } catch (err) {
      console.error('Error executing move:', err);
    }
  };

  // 5. Elo Rating Adjustments Calculation
  const processRatingAdjustment = async () => {
    // Prevent double processing on same tab and cache check via localStorage
    if (ratingProcessed || localStorage.getItem(`rating_done_${gameId}`)) {
      return;
    }
    if (!game || !whiteProfile || !blackProfile) return;

    setRatingProcessed(true);
    localStorage.setItem(`rating_done_${gameId}`, 'true');

    // Elo variables
    const rW = whiteProfile.rating;
    const rB = blackProfile.rating;

    // Expected score
    const eW = 1 / (1 + Math.pow(10, (rB - rW) / 400));
    const eB = 1 / (1 + Math.pow(10, (rW - rB) / 400));

    // Actual score
    let sW = 0.5;
    let sB = 0.5;

    if (game.winner_id === game.white_player_id) {
      sW = 1;
      sB = 0;
    } else if (game.winner_id === game.black_player_id) {
      sW = 0;
      sB = 1;
    }

    const deltaW = Math.round(32 * (sW - eW));
    const deltaB = Math.round(32 * (sB - eB));

    setRatingDiff({ white: deltaW, black: deltaB });

    try {
      // Each player updates their own rating to prevent write conflicts
      if (currentUser.id === game.white_player_id) {
        const newRating = Math.max(100, rW + deltaW);
        await activeSupabase
          .from('profiles')
          .update({ rating: newRating })
          .eq('id', game.white_player_id);
      } else if (currentUser.id === game.black_player_id) {
        const newRating = Math.max(100, rB + deltaB);
        await activeSupabase
          .from('profiles')
          .update({ rating: newRating })
          .eq('id', game.black_player_id);
      }
    } catch (err) {
      console.error('Error updating profile ratings:', err);
    }
  };

  // 6. Draw / Resign triggers
  const handleResign = async () => {
    if (!game || game.status !== 'active') return;
    if (myRole === 'spectator') return;

    if (!window.confirm('Are you sure you want to resign?')) return;

    try {
      const winnerId = myRole === 'white' ? game.black_player_id : game.white_player_id;
      await activeSupabase
        .from('games')
        .update({
          status: 'resigned',
          winner_id: winnerId,
        })
        .eq('id', game.id);
    } catch (err) {
      console.error('Error resigning:', err);
    }
  };

  const handleOfferDraw = async () => {
    if (!game || game.status !== 'active') return;
    if (myRole === 'spectator') return;

    try {
      const nextStatus = myRole === 'white' ? 'draw_offered_w' : 'draw_offered_b';
      await activeSupabase
        .from('games')
        .update({
          status: nextStatus,
        })
        .eq('id', game.id);
    } catch (err) {
      console.error('Error offering draw:', err);
    }
  };

  const handleRespondDraw = async (accept: boolean) => {
    if (!game) return;
    try {
      const nextStatus = accept ? 'draw' : 'active';
      await activeSupabase
        .from('games')
        .update({
          status: nextStatus,
        })
        .eq('id', game.id);
    } catch (err) {
      console.error('Error responding to draw:', err);
    }
  };

  // 7. Format Clock Time Helpers
  const formatTime = (timeMs: number): string => {
    if (timeMs <= 0) return '0.00';
    const totalSecs = Math.ceil(timeMs / 1000);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;

    // Show tenths under 10 seconds like Lichess
    if (timeMs <= 10000) {
      const tenths = Math.floor((timeMs % 1000) / 100);
      return `${Math.floor(timeMs / 1000)}.${tenths}`;
    }

    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Render Loader
  if (!game || !whiteProfile || !blackProfile) {
    return (
      <div
        style={{
          display: 'flex',
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-bright)',
          fontSize: '1.2rem',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <Clock size={40} className="animate-spin" style={{ color: 'var(--accent)', marginBottom: '12px' }} />
          <div>Setting up game room...</div>
        </div>
      </div>
    );
  }

  // Clocks indicators variables
  const isWhiteTurn = game.turn === 'w';
  const isBlackTurn = game.turn === 'b';
  
  const whiteClockLow = whiteTime <= 30000;
  const blackClockLow = blackTime <= 30000;

  // Board flipping
  const boardOrientation = myRole === 'black' ? 'black' : 'white';

  // Opponent & User Profile Mapping
  const opponentProfile = myRole === 'white' ? blackProfile : whiteProfile;
  const opponentTime = myRole === 'white' ? blackTime : whiteTime;
  const opponentTurn = myRole === 'white' ? isBlackTurn : isWhiteTurn;
  const opponentClockLow = myRole === 'white' ? blackClockLow : whiteClockLow;
  const opponentOnline = myRole === 'white' ? isBlackOnline : isWhiteOnline;

  const myProfile = myRole === 'white' ? whiteProfile : blackProfile;
  const myTime = myRole === 'white' ? whiteTime : blackTime;
  const myTurn = myRole === 'white' ? isWhiteTurn : isBlackTurn;
  const myClockLow = myRole === 'white' ? whiteClockLow : blackClockLow;

  // Outcome string building
  let gameOutcomeMessage = '';
  if (game.status !== 'active' && game.status !== 'draw_offered_w' && game.status !== 'draw_offered_b') {
    if (game.status === 'draw' || game.status === 'stalemate' || game.status === 'draw_agreement') {
      gameOutcomeMessage = 'Draw Game';
    } else {
      const winnerName = game.winner_id === whiteProfile.id ? whiteProfile.username : blackProfile.username;
      let endingReason = '';
      if (game.status.startsWith('checkmate')) endingReason = 'by checkmate';
      else if (game.status === 'resigned') endingReason = 'by resignation';
      else if (game.status.startsWith('timeout')) endingReason = 'on time';
      else if (game.status.startsWith('disconnected_loss')) endingReason = 'by disconnection';

      gameOutcomeMessage = `${winnerName} wins ${endingReason}`;
    }
  }

  // Draw offered displays
  const isDrawOfferedByOpponent =
    (game.status === 'draw_offered_w' && myRole === 'black') ||
    (game.status === 'draw_offered_b' && myRole === 'white');

  const isDrawOfferedByMe =
    (game.status === 'draw_offered_w' && myRole === 'white') ||
    (game.status === 'draw_offered_b' && myRole === 'black');

  // Render Move List helper
  const renderMoves = () => {
    const pairs = [];
    for (let i = 0; i < game.moves.length; i += 2) {
      pairs.push({
        num: Math.floor(i / 2) + 1,
        white: game.moves[i],
        black: game.moves[i + 1] || '',
      });
    }
    return pairs.map((pair) => (
      <div
        key={pair.num}
        style={{
          display: 'grid',
          gridTemplateColumns: '30px 1fr 1fr',
          padding: '6px 12px',
          borderBottom: '1px solid #2d2b28',
          fontSize: '0.9rem',
          fontFamily: 'var(--font-mono)',
        }}
      >
        <span style={{ color: 'var(--text-muted)' }}>{pair.num}.</span>
        <span style={{ color: 'var(--text-bright)', fontWeight: 500 }}>{pair.white}</span>
        <span style={{ color: '#bababa' }}>{pair.black}</span>
      </div>
    ));
  };

  return (
    <div
      className="animate-fade-in"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '20px',
        width: '100%',
        maxWidth: '1050px',
        margin: '0 auto',
        padding: '20px',
      }}
    >
      {/* Disconnection Warning Card */}
      {disconnectCountdown !== null && disconnectCountdown > 0 && (
        <div
          style={{
            backgroundColor: 'var(--danger)',
            color: 'var(--text-bright)',
            padding: '12px 20px',
            borderRadius: '6px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 4px 15px rgba(0,0,0,0.3)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <WifiOff size={20} />
            Opponent disconnected! Claiming victory in {disconnectCountdown} seconds...
          </div>
        </div>
      )}

      {/* Main Board + Sidebar Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(300px, 600px) minmax(280px, 1fr)',
          gap: '24px',
          alignItems: 'start',
        }}
        className="responsive-game-grid"
      >
        {/* Left Side: Chess Board */}
        <div>
          <ChessBoard
            fen={game.fen}
            turn={game.turn}
            orientation={boardOrientation}
            interactive={game.status === 'active' && myTurn}
            lastMove={
              game.moves.length > 0
                ? {
                    from: localChessRef.current.history({ verbose: true }).slice(-1)[0]?.from || '',
                    to: localChessRef.current.history({ verbose: true }).slice(-1)[0]?.to || '',
                  }
                : null
            }
            onMove={handleMove}
          />
        </div>

        {/* Right Side: Game Sidebar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', height: '100%' }}>
          {/* Opponent Info card */}
          <div
            className="card"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderLeft: opponentTurn && game.status === 'active' ? '4px solid var(--accent)' : '1px solid var(--border-color)',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div
                  style={{
                    width: '10px',
                    height: '10px',
                    borderRadius: '50%',
                    backgroundColor: opponentOnline ? '#22c55e' : '#ef4444',
                  }}
                />
                <span style={{ fontWeight: 600, color: 'var(--text-bright)' }}>{opponentProfile.username}</span>
                {!opponentOnline && <span style={{ fontSize: '0.75rem', color: 'var(--danger)' }}>(Offline)</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                <Award size={12} />
                {opponentProfile.rating}
                {ratingDiff && (
                  <span style={{ color: (myRole === 'white' ? ratingDiff.black : ratingDiff.white) >= 0 ? '#22c55e' : '#ef4444', fontWeight: 600, marginLeft: '4px' }}>
                    {(myRole === 'white' ? ratingDiff.black : ratingDiff.white) >= 0 ? '+' : ''}
                    {myRole === 'white' ? ratingDiff.black : ratingDiff.white}
                  </span>
                )}
              </div>
            </div>

            {/* Timer Display */}
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '1.4rem',
                fontWeight: 600,
                padding: '6px 12px',
                borderRadius: '4px',
                backgroundColor: opponentTurn && game.status === 'active' ? 'var(--accent)' : 'var(--bg-primary)',
                color: opponentTurn && game.status === 'active' ? 'var(--text-bright)' : opponentClockLow && game.status === 'active' ? 'var(--danger)' : 'var(--text-primary)',
                transition: 'all 0.15s ease',
                border: opponentClockLow && game.status === 'active' ? '1px solid var(--danger)' : '1px solid var(--border-color)',
              }}
            >
              {formatTime(opponentTime)}
            </div>
          </div>

          {/* Moves History & Action Area */}
          <div
            className="card"
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              padding: '16px',
              minHeight: '260px',
              maxHeight: '340px',
            }}
          >
            <h3 style={{ margin: '0 0 12px 0', fontSize: '1rem', color: 'var(--text-bright)', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
              Moves List
            </h3>

            {/* Scrollable moves container */}
            <div style={{ flex: 1, overflowY: 'auto', marginBottom: '16px', backgroundColor: 'var(--bg-primary)', borderRadius: '4px' }}>
              {game.moves.length === 0 ? (
                <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  No moves made yet. White moves first.
                </div>
              ) : (
                renderMoves()
              )}
            </div>

            {/* Game Actions Footer */}
            {game.status === 'active' && myRole !== 'spectator' && (
              <div style={{ display: 'flex', gap: '12px' }}>
                <button onClick={handleOfferDraw} className="btn btn-secondary" style={{ flex: 1, padding: '8px 12px', fontSize: '0.85rem' }}>
                  <HelpCircle size={16} />
                  Offer Draw
                </button>
                <button onClick={handleResign} className="btn btn-danger" style={{ flex: 1, padding: '8px 12px', fontSize: '0.85rem' }}>
                  <Flag size={16} />
                  Resign
                </button>
              </div>
            )}

            {/* Draw Offer Accept/Decline Overlay */}
            {isDrawOfferedByOpponent && game.status === 'active' && (
              <div
                style={{
                  backgroundColor: 'var(--bg-primary)',
                  border: '1px solid var(--accent)',
                  borderRadius: '6px',
                  padding: '12px',
                  textAlign: 'center',
                  marginTop: '10px',
                  animation: 'fadeIn 0.2s ease-out',
                }}
              >
                <div style={{ fontSize: '0.85rem', color: 'var(--text-bright)', marginBottom: '8px', fontWeight: 500 }}>
                  🤝 Draw offered by opponent
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={() => handleRespondDraw(true)} className="btn btn-success" style={{ flex: 1, padding: '6px', fontSize: '0.75rem' }}>
                    Accept
                  </button>
                  <button onClick={() => handleRespondDraw(false)} className="btn btn-danger" style={{ flex: 1, padding: '6px', fontSize: '0.75rem' }}>
                    Decline
                  </button>
                </div>
              </div>
            )}

            {isDrawOfferedByMe && game.status === 'active' && (
              <div
                style={{
                  backgroundColor: 'var(--bg-primary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '8px',
                  textAlign: 'center',
                  fontSize: '0.8rem',
                  color: 'var(--warning)',
                  marginTop: '10px',
                }}
              >
                Waiting for opponent response to draw offer...
              </div>
            )}

            {/* Finished Game Overlay */}
            {game.status !== 'active' && (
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
                <div style={{ fontWeight: 700, color: 'var(--text-bright)', fontSize: '1.05rem', marginBottom: '4px' }}>
                  {gameOutcomeMessage}
                </div>
                <p style={{ margin: '0 0 12px 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  This game is completed.
                </p>
                <button onClick={onLeaveGame} className="btn btn-primary" style={{ width: '100%', padding: '8px' }}>
                  <LogOut size={16} />
                  Leave Game
                </button>
              </div>
            )}
          </div>

          {/* My Info card */}
          <div
            className="card"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderLeft: myTurn && game.status === 'active' ? '4px solid var(--accent)' : '1px solid var(--border-color)',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#22c55e' }} />
                <span style={{ fontWeight: 600, color: 'var(--text-bright)' }}>
                  {myProfile.username} <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>(You)</span>
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                <Award size={12} />
                {myProfile.rating}
                {ratingDiff && (
                  <span style={{ color: (myRole === 'white' ? ratingDiff.white : ratingDiff.black) >= 0 ? '#22c55e' : '#ef4444', fontWeight: 600, marginLeft: '4px' }}>
                    {(myRole === 'white' ? ratingDiff.white : ratingDiff.black) >= 0 ? '+' : ''}
                    {myRole === 'white' ? ratingDiff.white : ratingDiff.black}
                  </span>
                )}
              </div>
            </div>

            {/* Timer Display */}
            <div
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '1.4rem',
                fontWeight: 600,
                padding: '6px 12px',
                borderRadius: '4px',
                backgroundColor: myTurn && game.status === 'active' ? 'var(--accent)' : 'var(--bg-primary)',
                color: myTurn && game.status === 'active' ? 'var(--text-bright)' : myClockLow && game.status === 'active' ? 'var(--danger)' : 'var(--text-primary)',
                transition: 'all 0.15s ease',
                border: myClockLow && game.status === 'active' ? '1px solid var(--danger)' : '1px solid var(--border-color)',
              }}
            >
              {formatTime(myTime)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default GameRoom;
