import type {
  MeldType,
  RuleConfig,
  RuleSetId,
  SeatIndex,
  TileId,
  TileKind,
  Wind,
  WinType,
} from '../../core';
import {
  getTileInfo,
  getTileLabel,
  resolveMinFan,
  tileIdToKind,
  tileKindToId,
} from '../../core';

export const WIND_NAMES: Readonly<Record<Wind, string>> = {
  east: '东',
  south: '南',
  west: '西',
  north: '北',
};

export const SEAT_NAMES: Readonly<Record<SeatIndex, string>> = {
  0: '我 (南/底)',
  1: '右家',
  2: '对家',
  3: '左家',
};

export const SHORT_SEAT_NAMES: Readonly<Record<SeatIndex, string>> = {
  0: '我',
  1: '右家',
  2: '对家',
  3: '左家',
};

export function formatSeatLabel(seat: SeatIndex, viewerSeat: SeatIndex = 0): string {
  if (seat === viewerSeat) return '我';
  const rel = ((seat - viewerSeat + 4) % 4) as 0 | 1 | 2 | 3;
  switch (rel) {
    case 1:
      return '下家(右)';
    case 2:
      return '对家(上)';
    case 3:
      return '上家(左)';
    default:
      return `玩家${seat + 1}`;
  }
}

export function formatWind(wind: Wind): string {
  return WIND_NAMES[wind];
}

export function formatPrevalentWind(wind: Wind): string {
  return `${WIND_NAMES[wind]}风圈`;
}

export function formatRuleSetName(ruleSetId: RuleSetId): string {
  return ruleSetId === 'mcr' ? '国标麻将' : '河南麻将';
}

export function getRuleConfigTags(config: RuleConfig): string[] {
  if (config.ruleSetId === 'mcr') {
    const minFan = resolveMinFan(config);
    return [
      config.includeFlowers ? '144张带花' : '136张无花',
      `${minFan}番起胡`,
      config.allowChi ? '允许吃牌' : '不可吃牌',
      config.allowMultiWin ? '一炮多响' : '截胡',
      `底分 ${config.baseScore}`,
      config.matchMode === 'fixed' ? `定局 ${config.totalRounds} 局` : '自由局',
    ];
  }

  return [
    config.includeHonors ? '136张带风' : '108张无风',
    config.enableHun ? '带混儿' : '纯素无混',
    config.winMode === 'self_draw_only' ? '仅自摸' : '可点炮',
    config.enableXiaPao ? '下跑' : '无下跑',
    `底分 ${config.baseScore}`,
    config.matchMode === 'fixed' ? `定局 ${config.totalRounds} 局` : '自由局',
  ];
}

export function formatRuleSummary(config: RuleConfig): string {
  const prefix = formatRuleSetName(config.ruleSetId);
  return `${prefix} · ${getRuleConfigTags(config).join(' · ')}`;
}

export function formatTileName(tileId: TileId): string {
  return getTileLabel(tileIdToKind(tileId));
}

export function formatTileKindName(kind: TileKind): string {
  return getTileLabel(kind);
}

export function formatMeldType(type: MeldType): string {
  switch (type) {
    case 'chi':
      return '吃';
    case 'peng':
      return '碰';
    case 'exposed_kong':
      return '点杠';
    case 'added_kong':
      return '补杠';
    case 'concealed_kong':
      return '暗杠';
  }
}

export function formatWinType(winType?: WinType): string {
  switch (winType) {
    case 'self_draw':
      return '自摸胡牌';
    case 'discard_win':
      return '点炮胡牌';
    case 'robbing_kong':
      return '抢杠胡牌';
    default:
      return '胡牌';
  }
}

export function sortHandTiles(
  hand: readonly TileId[],
  hunKind: TileKind | null,
  lastDrawnTile?: TileId | null,
): { sorted: TileId[]; drawnTile: TileId | null } {
  let drawnTile: TileId | null = null;
  const remaining = [...hand];

  if (lastDrawnTile !== null && lastDrawnTile !== undefined) {
    const idx = remaining.indexOf(lastDrawnTile);
    if (idx !== -1) {
      drawnTile = remaining[idx];
      remaining.splice(idx, 1);
    }
  }

  remaining.sort((a, b) => {
    const kindA = tileIdToKind(a);
    const kindB = tileIdToKind(b);
    const aIsHun = hunKind !== null && kindA === hunKind ? 0 : 1;
    const bIsHun = hunKind !== null && kindB === hunKind ? 0 : 1;
    if (aIsHun !== bIsHun) return aIsHun - bIsHun;
    return a - b;
  });

  return { sorted: remaining, drawnTile };
}

export function kindToSampleTileId(kind: TileKind): TileId {
  return tileKindToId(kind, 0);
}

export function describeTile(tileId: TileId) {
  return getTileInfo(tileId);
}
