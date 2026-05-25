import React from 'react';

interface ChessPieceProps {
  type: 'p' | 'r' | 'n' | 'b' | 'q' | 'k';
  color: 'w' | 'b';
  size?: string | number;
  className?: string;
}

export const ChessPiece: React.FC<ChessPieceProps> = ({
  type,
  color,
  size = '100%',
  className = '',
}) => {
  const isWhite = color === 'w';
  const strokeColor = isWhite ? '#000000' : '#ffffff';
  const fillColor = isWhite ? '#ffffff' : '#404040';

  // Crisp standard vector representations for Chess pieces (including XML namespaces for WebKit compatibility)
  switch (type) {
    case 'p': // Pawn
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 45 45"
          width={size}
          height={size}
          className={className}
          style={{ display: 'block' }}
        >
          <path
            d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-.83.62-1.41 1.61-1.41 2.72 0 1.93 1.57 3.5 3.5 3.5h4c1.93 0 3.5-1.57 3.5-3.5 0-1.11-.58-2.1-1.41-2.72C28.06 24.84 29 23.03 29 21c0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'r': // Rook
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 45 45"
          width={size}
          height={size}
          className={className}
          style={{ display: 'block' }}
        >
          <g
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 39h27v-3H9v3zM12 36h21l-1.5-4h-18L12 36zM13 32h19v-14H13v14z" />
            <path d="M13 18l1.5-3h16l1.5 3H13zM9 15h27v-3H33v2h-3v-2h-3v2h-3v-2h-3v2h-3v-2H9v3z" />
          </g>
        </svg>
      );

    case 'n': // Knight
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 45 45"
          width={size}
          height={size}
          className={className}
          style={{ display: 'block' }}
        >
          <g
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M 22,10 C 22,10 19,11 16,15 C 13,19 13,23 13,23 C 13,23 14,20 18,20 C 18,20 17,21 15,24 C 13,27 13,30 13,30 C 13,30 14,27 18,28 C 18,28 17,29 16,31 C 15,33 16,35 16,35 C 16,35 21,37 28,32 C 35,27 37,18 32,12 C 27,6 22,10 22,10 z" />
            <path d="M 9,39 L 36,39 L 36,36 L 9,36 L 9,39 z" />
            <path d="M 11,36 L 34,36 L 31,32 L 14,32 L 11,36 z" />
            <circle cx="28" cy="18" r="2" fill={isWhite ? '#000' : '#fff'} stroke="none" />
          </g>
        </svg>
      );

    case 'b': // Bishop
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 45 45"
          width={size}
          height={size}
          className={className}
          style={{ display: 'block' }}
        >
          <g
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 39h27v-3H9v3zM11.5 32c0 2.5 2 4.5 4.5 4.5h13c2.5 0 4.5-2 4.5-4.5s-2-4.5-4.5-4.5H16c-2.5 0-4.5 2-4.5 4.5zM15 27.5C15 21 22.5 13 22.5 13S30 21 30 27.5H15z" />
            <circle cx="22.5" cy="10" r="2.5" />
            <path d="M17.5 18h10M22.5 14v10" stroke={strokeColor} strokeWidth="1.5" />
          </g>
        </svg>
      );

    case 'q': // Queen
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 45 45"
          width={size}
          height={size}
          className={className}
          style={{ display: 'block' }}
        >
          <g
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 39h27v-3H9v3zM12 36h21l-1.5-4h-18L12 36z" />
            <path d="M12.5 32c0-5 2.5-12 2.5-12s3 7 7.5 7.5c4.5-.5 7.5-7.5 7.5-7.5s2.5 7 2.5 12H12.5z" />
            <path d="M9 26c0-4 3.5-14 3.5-14S16 20 22.5 20s10-8 10-8 3.5 10 3.5 14H9z" />
            <circle cx="9" cy="12" r="2" />
            <circle cx="12.5" cy="12" r="2" />
            <circle cx="22.5" cy="8" r="2" />
            <circle cx="32.5" cy="12" r="2" />
            <circle cx="36" cy="12" r="2" />
          </g>
        </svg>
      );

    case 'k': // King
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 45 45"
          width={size}
          height={size}
          className={className}
          style={{ display: 'block' }}
        >
          <g
            fill={fillColor}
            stroke={strokeColor}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M8.5 36H36.5V39H8.5V36z" />
            <path d="M11.5 32H33.5V35H11.5V32z" />
            <path d="M11.5 32C11.5 24 16 17 22.5 17S33.5 24 33.5 32H11.5z" />
            <path d="M18 17h9M22.5 12.5v9" stroke={strokeColor} strokeWidth="1.5" />
            <path d="M11.5 26.5c2.5 1.5 6 2 11 2s8.5-.5 11-2" fill="none" />
            <path d="M22.5 6v6M19.5 9h6" stroke={strokeColor} strokeWidth="1.5" />
          </g>
        </svg>
      );

    default:
      return null;
  }
};

export default ChessPiece;
