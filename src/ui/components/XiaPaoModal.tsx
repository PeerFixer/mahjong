import React from 'react';
import type { SeatIndex } from '../../core';

export interface XiaPaoModalProps {
  roundIndex: number;
  dealerSeat: SeatIndex;
  dealerName?: string;
  viewerSeat: SeatIndex;
  maxXiaPao: number;
  onSelect: (pao: 0 | 1 | 2 | 3) => void;
}

export const XiaPaoModal: React.FC<XiaPaoModalProps> = ({
  roundIndex,
  dealerSeat,
  dealerName,
  viewerSeat,
  maxXiaPao,
  onSelect,
}) => {
  const options = ([0, 1, 2, 3] as const).filter((v) => v <= maxXiaPao);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl bg-slate-900/95 border border-amber-400/50 shadow-2xl p-6 text-center space-y-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold">
            第 {roundIndex} 局 · 下跑阶段
          </div>
          <h2 className="text-xl font-bold text-white">请选择本局下跑分</h2>
          <p className="text-xs text-slate-300">
            {dealerSeat === viewerSeat
              ? '本局由你坐庄。'
              : `本局由 ${dealerName ?? `玩家 ${dealerSeat + 1}`} 坐庄。`}
            下跑分在胡牌结算时附加（跑分 = 赢家跑 + 输家跑），不参与翻倍。
          </p>
        </div>

        <div className="grid grid-cols-4 gap-3">
          {options.map((pao) => (
            <button
              key={pao}
              type="button"
              onClick={() => onSelect(pao)}
              className="group flex flex-col items-center justify-center py-4 px-2 rounded-xl bg-slate-800/90 hover:bg-emerald-700 border border-slate-600 hover:border-amber-400 transition-all cursor-pointer shadow-md"
            >
              <span className="text-2xl font-extrabold text-amber-300 group-hover:text-white">
                {pao}
              </span>
              <span className="text-xs text-slate-300 group-hover:text-emerald-100 mt-1">
                {pao === 0 ? '不下跑' : `${pao} 跑`}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
