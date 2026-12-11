'use client';

import { Plus, Minus } from 'lucide-react';

export default function GearCard({ item, onIncrement, onDecrement }) {
  const isSelected = item.count > 0;

  return (
    <div
      className={`
        bg-[#1a2632] border rounded-xl p-4 flex flex-col gap-4 transition-all duration-200 cursor-pointer group shadow-sm
        ${isSelected
          ? 'border-[#a855f7]/30 opacity-100 ring-1 ring-[#a855f7]/10'
          : 'border-[#223949] opacity-80 hover:opacity-100 hover:border-[#a855f7]/30'}
      `}
    >
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div
            className={`
              p-2.5 rounded-lg transition-colors
              ${isSelected
                ? 'bg-[#ffb000] text-black'
                : 'bg-[#ff6a00]/10 text-[#ff6a00] group-hover:bg-[#ffb000] group-hover:text-white'}
            `}
          >
            <item.icon className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-bold text-white leading-tight">{item.name}</h3>
            <p className="text-xs text-white/50 mt-0.5 tracking-wide">{item.type}</p>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between bg-black/30 rounded-lg p-1.5 border border-[#223949]">
        <button
          onClick={() => onDecrement(item.id)}
          className={`
            w-8 h-8 rounded flex items-center justify-center transition-colors
            ${isSelected
              ? 'bg-[#ffb000] hover:bg-[#ff6a00]/90 hover:bg-none text-black shadow-lg'
              : 'bg-white/10 hover:bg-white/20 text-white'}
           min-h-11 min-w-11`} aria-label="Decrease" title="Decrease">
          <Minus className="w-4 h-4" />
        </button>

        <span className={`font-mono font-bold text-lg ${isSelected ? 'text-white' : 'text-white/40'}`}>
          {item.count}
        </span>

        <button
          onClick={() => onIncrement(item.id)}
          className={`
            w-8 h-8 rounded flex items-center justify-center transition-colors
            ${isSelected
              ? 'bg-[#ffb000] hover:bg-[#ff6a00]/90 hover:bg-none text-black shadow-lg'
              : 'bg-white/10 hover:bg-white/20 text-white'}
           min-h-11 min-w-11`}
         aria-label="Add" title="Add">
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}