import React, { useState, useEffect } from 'react';
import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import ChessPiece from './ChessPieces';

interface ChessBoardProps {
  fen: string;
  turn: 'w' | 'b';
  orientation: 'white' | 'black';
  interactive: boolean; // True if it is this player's turn
  lastMove: { from: string; to: string } | null;
  onMove: (move: { from: string; to: string; promotion?: string }) => void;
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  turn,
  orientation,
  interactive,
  lastMove,
  onMove,
}) => {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [validMoves, setValidMoves] = useState<string[]>([]);
  const [promotionPending, setPromotionPending] = useState<{
    from: string;
    to: string;
  } | null>(null);

  // Initialize chess instance locally for move checking
  const [localChess, setLocalChess] = useState<Chess>(() => new Chess(fen));

  // Sync local chess with incoming FEN
  useEffect(() => {
    try {
      setLocalChess(new Chess(fen));
      setSelectedSquare(null);
      setValidMoves([]);
      setPromotionPending(null);
    } catch (e) {
      console.error('Invalid FEN passed to ChessBoard:', fen, e);
    }
  }, [fen]);

  // Determine ranks & files to display based on board flip
  const isFlipped = orientation === 'black';
  const ranks = isFlipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const files = isFlipped ? ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'] : ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  // Identify checked king square
  const inCheck = localChess.inCheck();
  let checkedKingSquare: string | null = null;
  if (inCheck) {
    const board = localChess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = board[r][c];
        if (sq && sq.type === 'k' && sq.color === localChess.turn()) {
          checkedKingSquare = sq.square;
        }
      }
    }
  }

  // Click handler for a square
  const handleSquareClick = (square: string) => {
    if (!interactive || promotionPending) return;

    const piece = localChess.get(square as Square);

    // If a piece of current turn's color is clicked, select it
    if (piece && piece.color === turn) {
      setSelectedSquare(square);
      // Fetch legal moves for this square
      const moves = localChess.moves({ square: square as Square, verbose: true });
      setValidMoves(moves.map((m) => m.to));
    }
    // If a valid move is clicked
    else if (selectedSquare && validMoves.includes(square)) {
      triggerMove(selectedSquare, square);
    }
    // Clicking empty space or opponent piece without a valid move selected
    else {
      setSelectedSquare(null);
      setValidMoves([]);
    }
  };

  // Drag handlers
  const handleDragStart = (e: React.DragEvent, square: string) => {
    if (!interactive || promotionPending) {
      e.preventDefault();
      return;
    }
    const piece = localChess.get(square as Square);
    if (!piece || piece.color !== turn) {
      e.preventDefault();
      return;
    }
    setSelectedSquare(square);
    const moves = localChess.moves({ square: square as Square, verbose: true });
    setValidMoves(moves.map((m) => m.to));
    
    // Set transfer data
    e.dataTransfer.setData('text/plain', square);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, targetSquare: string) => {
    e.preventDefault();
    const sourceSquare = e.dataTransfer.getData('text/plain');
    if (sourceSquare && validMoves.includes(targetSquare)) {
      triggerMove(sourceSquare, targetSquare);
    } else {
      setSelectedSquare(null);
      setValidMoves([]);
    }
  };

  // Check and execute move (handle promotions)
  const triggerMove = (from: string, to: string) => {
    const moves = localChess.moves({ square: from as Square, verbose: true });
    const isPromotion = moves.some(
      (m) => m.to === to && m.flags.includes('p')
    );

    if (isPromotion) {
      setPromotionPending({ from, to });
    } else {
      onMove({ from, to });
      setSelectedSquare(null);
      setValidMoves([]);
    }
  };

  // Handle promotion choice selection
  const handlePromotionSelect = (pieceCode: 'q' | 'r' | 'b' | 'n') => {
    if (promotionPending) {
      onMove({
        from: promotionPending.from,
        to: promotionPending.to,
        promotion: pieceCode,
      });
      setPromotionPending(null);
      setSelectedSquare(null);
      setValidMoves([]);
    }
  };

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        paddingBottom: '100%', // Create perfect 1:1 square ratio container
        backgroundColor: 'var(--bg-secondary)',
        borderRadius: '6px',
        overflow: 'hidden',
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* 8x8 Grid Container */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(8, 1fr)',
          gridTemplateRows: 'repeat(8, 1fr)',
        }}
      >
        {ranks.map((rank, rIdx) => {
          return files.map((file, fIdx) => {
            const squareStr = `${file}${rank}`;
            const piece = localChess.get(squareStr as Square);
            const isLight = ((file.charCodeAt(0) - 97) + (8 - rank)) % 2 === 0;

            const isSelected = selectedSquare === squareStr;
            const isValidDestination = validMoves.includes(squareStr);
            const isCapturedDestination = isValidDestination && piece !== null;
            const isLastMoveSrc = lastMove?.from === squareStr;
            const isLastMoveDst = lastMove?.to === squareStr;
            const isKingInCheck = checkedKingSquare === squareStr;

            // Ranks and files display (Lichess coordinates)
            const showRankLabel = fIdx === 0;
            const showFileLabel = rIdx === 7;

            return (
              <div
                key={squareStr}
                onClick={() => handleSquareClick(squareStr)}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, squareStr)}
                style={{
                  position: 'relative',
                  backgroundColor: isLight ? 'var(--board-light)' : 'var(--board-dark)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: interactive ? 'pointer' : 'default',
                  userSelect: 'none',
                }}
              >
                {/* Visual Highlights */}
                {(isLastMoveSrc || isLastMoveDst) && (
                  <div className="square-highlight last-move" />
                )}
                {isSelected && <div className="square-highlight selected" />}
                {isValidDestination && !isCapturedDestination && (
                  <div className="square-highlight valid-move" />
                )}
                {isCapturedDestination && (
                  <div className="square-highlight valid-capture" />
                )}
                {isKingInCheck && <div className="square-highlight check" />}

                {/* Coordinate Labels */}
                {showRankLabel && (
                  <span
                    className="coordinate rank"
                    style={{
                      color: isLight ? 'var(--board-dark)' : 'var(--board-light)',
                    }}
                  >
                    {rank}
                  </span>
                )}
                {showFileLabel && (
                  <span
                    className="coordinate file"
                    style={{
                      color: isLight ? 'var(--board-dark)' : 'var(--board-light)',
                    }}
                  >
                    {file}
                  </span>
                )}

                {/* Chess Piece Rendering */}
                {piece && (
                  <div
                    draggable={interactive && piece.color === turn}
                    onDragStart={(e) => handleDragStart(e, squareStr)}
                    style={{
                      position: 'absolute',
                      width: '85%',
                      height: '85%',
                      top: '7.5%',
                      left: '7.5%',
                      zIndex: 2,
                      transition: 'transform 0.1s ease',
                      cursor: interactive && piece.color === turn ? 'grab' : 'default',
                    }}
                    onMouseDown={(e) => {
                      if (interactive && piece.color === turn) {
                        e.currentTarget.style.cursor = 'grabbing';
                      }
                    }}
                    onMouseUp={(e) => {
                      if (interactive && piece.color === turn) {
                        e.currentTarget.style.cursor = 'grab';
                      }
                    }}
                  >
                    <ChessPiece type={piece.type} color={piece.color} />
                  </div>
                )}
              </div>
            );
          });
        })}
      </div>

      {/* Promotion Choice Overlay Popover */}
      {promotionPending && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10,
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '2px solid var(--border-color)',
              borderRadius: '8px',
              padding: '16px',
              textAlign: 'center',
              boxShadow: '0 8px 30px rgba(0,0,0,0.6)',
              animation: 'fadeIn 0.2s ease-out',
            }}
          >
            <h3 style={{ margin: '0 0 12px 0', fontSize: '1.1rem', color: 'var(--text-bright)' }}>
              Promote Pawn to:
            </h3>
            <div style={{ display: 'flex', gap: '12px' }}>
              {(['q', 'r', 'b', 'n'] as const).map((pCode) => (
                <button
                  key={pCode}
                  onClick={() => handlePromotionSelect(pCode)}
                  style={{
                    width: '60px',
                    height: '60px',
                    backgroundColor: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.1s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = 'var(--accent)';
                    e.currentTarget.style.transform = 'scale(1.05)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'var(--bg-tertiary)';
                    e.currentTarget.style.transform = 'scale(1)';
                  }}
                >
                  <div style={{ width: '40px', height: '40px' }}>
                    <ChessPiece type={pCode} color={turn} />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ChessBoard;
