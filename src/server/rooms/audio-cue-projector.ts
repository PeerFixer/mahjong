import type { GameEvent, PlayerView, SeatIndex } from '../../core';
import type { AudioCueEvent } from '../../protocol';

/**
 * Projects authoritative engine GameEvents + a viewer's redacted PlayerView into
 * anti-cheat-safe AudioCueEvents for that specific viewer.
 *
 * Security invariants (PROTOCOL_V2 §3.3 & §4.2, ARCHITECTURE_V3 §2.5 & §5.2):
 * - `tile_draw` NEVER includes any tile ID.
 * - `meld_kong` NEVER includes any tiles (protects concealed kongs).
 * - `flower_replace` aggregates consecutive `flower_replaced` events per seat and NEVER includes `replacementTile` or `flowerTile`.
 * - `turn_attention` is ONLY emitted when `view.legalActions.length > 0` for `viewerSeat`.
 */
export function projectAudioCues(
  events: readonly GameEvent[],
  view: PlayerView,
  viewerSeat: SeatIndex,
): readonly AudioCueEvent[] {
  const cues: AudioCueEvent[] = [];

  for (const event of events) {
    switch (event.type) {
      case 'tiles_dealt':
        cues.push({ kind: 'round_deal' });
        break;

      case 'xiapao_revealed':
        cues.push({ kind: 'xiapao_done' });
        break;

      case 'tile_drawn':
        cues.push({
          kind: 'tile_draw',
          seat: event.seat,
          fromTail: event.fromTail,
        });
        break;

      case 'tile_discarded':
        cues.push({
          kind: 'tile_discard',
          seat: event.seat,
          tile: event.tile,
        });
        break;

      case 'meld_formed': {
        const meldType = event.meld.type;
        if (meldType === 'peng') {
          cues.push({ kind: 'meld_peng', seat: event.seat });
        } else if (meldType === 'chi') {
          cues.push({ kind: 'meld_chi', seat: event.seat });
        } else if (
          meldType === 'exposed_kong' ||
          meldType === 'added_kong' ||
          meldType === 'concealed_kong'
        ) {
          cues.push({
            kind: 'meld_kong',
            seat: event.seat,
            kongType: meldType,
          });
        }
        break;
      }

      case 'flower_replaced': {
        const last = cues[cues.length - 1];
        if (last && last.kind === 'flower_replace' && last.seat === event.seat) {
          cues[cues.length - 1] = {
            kind: 'flower_replace',
            seat: event.seat,
            count: last.count + 1,
          };
        } else {
          cues.push({
            kind: 'flower_replace',
            seat: event.seat,
            count: 1,
          });
        }
        break;
      }

      case 'round_won': {
        const settlement = event.settlement;
        const winType = settlement.winType ?? 'self_draw';
        const isFourHun = settlement.winners.some((w) =>
          w.multipliers.some((m) => m.code === 'four_hun'),
        );
        const winnerSeats = settlement.winners.map((w) => w.seat);
        cues.push({
          kind: 'round_hu',
          winType,
          isFourHun,
          winnerSeats,
        });
        break;
      }

      case 'round_drawn':
        cues.push({ kind: 'round_draw' });
        break;

      default:
        break;
    }
  }

  // Targeted turn attention cue — strictly private to viewerSeat
  if (view.legalActions.length > 0) {
    if (view.phase === 'playing_turn' && view.turnSeat === viewerSeat) {
      cues.push({ kind: 'turn_attention', reason: 'my_turn' });
    } else if (view.phase === 'awaiting_claim' || view.phase === 'awaiting_rob_kong') {
      cues.push({ kind: 'turn_attention', reason: 'claim_available' });
    }
  }

  return cues;
}
