import { tileKindToId, type Meld, type SeatIndex, type TileId, type TileKind } from '../../src/core';

/**
 * Convert a list of TileKinds into unique physical TileIds (assigning copyIndex 0..3).
 */
export function tilesFromKinds(kinds: readonly TileKind[]): TileId[] {
  const used = new Map<TileKind, number>();
  return kinds.map((kind) => {
    const idx = used.get(kind) ?? 0;
    used.set(kind, idx + 1);
    return tileKindToId(kind, idx);
  });
}

export function makePeng(kind: TileKind, fromSeat: SeatIndex = 1): Meld {
  return {
    type: 'peng',
    tiles: [tileKindToId(kind, 0), tileKindToId(kind, 1), tileKindToId(kind, 2)],
    claimedTile: tileKindToId(kind, 0),
    fromSeat,
    isConcealed: false,
  };
}

export function makeConcealedKong(kind: TileKind): Meld {
  return {
    type: 'concealed_kong',
    tiles: [
      tileKindToId(kind, 0),
      tileKindToId(kind, 1),
      tileKindToId(kind, 2),
      tileKindToId(kind, 3),
    ],
    isConcealed: true,
  };
}
