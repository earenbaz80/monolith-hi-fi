import React from 'react';

/** The two-corner cut the key row shares: top-left and bottom-right. */
export const TWO_CORNER_CLIP =
  'polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px)';

interface DeckPlateProps {
  /** The notch of this key: every plate cuts its own corners. */
  clipPath: string;
  /** Gradient, hover, border and transition classes of the face. */
  face: string;
  /** `key` sits on the deck surface; `latch` sits deeper in the seam. */
  shadow?: 'key' | 'latch';
}

/**
 * The plate behind a tactile key: a face cut to the key's notch, with a shadow
 * that follows the cut.
 *
 * The shadow lives on the wrapper on purpose. A filter inside the clipped box
 * is removed with the corners it hangs from, which is how these keys lost their
 * depth before. One piece for the cut, the face and the shadow also means a key
 * cannot drift from the rest when one of them changes.
 *
 * The key's own content paints above the plate, so a child of a key that uses
 * this component has to be positioned (`relative`).
 */
export const DeckPlate: React.FC<DeckPlateProps> = ({ clipPath, face, shadow = 'key' }) => (
  <span
    aria-hidden="true"
    className={`pointer-events-none absolute inset-0 ${
      shadow === 'latch'
        ? 'drop-shadow-[0_5px_8px_rgba(0,0,0,0.4)]'
        : 'drop-shadow-[0_3px_4px_rgba(17,19,23,0.22)] dark:drop-shadow-[0_3px_5px_rgba(0,0,0,0.55)]'
    }`}
  >
    <span className={`absolute inset-0 ${face}`} style={{ clipPath }} />
  </span>
);
