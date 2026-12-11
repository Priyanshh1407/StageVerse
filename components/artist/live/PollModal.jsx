'use client';

import { useState } from 'react';
import { Check, X, Activity } from 'lucide-react';

export default function PollModal({ isOpen, onClose, onActivate, pollData }) {
  const [selectedOptionId, setSelectedOptionId] = useState(null);

  if (!isOpen || !pollData) return null;

  const question = pollData.data?.question || "Poll Question";
  const options = pollData.data?.options || [];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#050505]/90 p-4 animate-in fade-in duration-200">

      {}
      <div className="absolute top-0 left-0 w-full h-full bg-[radial-gradient(circle_at_50%_0%,rgba(255,106,0,0.15),transparent_70%)] pointer-events-none"></div>
      <div className="absolute bottom-0 right-0 w-96 h-96 bg-[#ff6a00]/5 rounded-full blur-3xl pointer-events-none"></div>

      <div className="w-full max-w-md relative z-10 flex flex-col justify-between bg-[#121212] border border-white/10 rounded-lg overflow-hidden shadow-2xl">

        {}
        <button onClick={onClose} className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors z-20 min-h-11 min-w-11 inline-grid place-items-center" aria-label="Close" title="Close">
          <X className="w-6 h-6" />
        </button>

        <header className="text-center pt-8 px-6">
          <div className="inline-flex items-center justify-center gap-2 mb-4">
            <span className="relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-red-600"></span>
            </span>
            <span className="text-xs font-bold text-red-500">Live Poll Preview</span>
          </div>
          <h1 className="text-2xl font-black leading-tight tracking-tight mb-2 text-white">
            {question}
          </h1>
          <p className="text-slate-400 font-medium text-sm">Review the poll below before launching to fans.</p>
        </header>

        <div className="flex-1 flex flex-col gap-4 p-6 max-h-[50vh] overflow-y-auto custom-scrollbar">
          {options.map((opt, idx) => {
            const text = typeof opt === 'string' ? opt : opt.text;
            const id = opt._id || idx;
            const isSelected = selectedOptionId === id;

            return (
              <div
                key={id}
                onClick={() => setSelectedOptionId(id)}
                className={`cursor-pointer w-full rounded-lg bg-[#1a1a1a] border-2 p-5 flex flex-col justify-between relative overflow-hidden transition-all ${isSelected ? 'border-[#ffb000] bg-[#ff6a00]/10' : 'border-white/10 hover:border-white/20'}`}
              >
                <div className="flex justify-between items-start relative z-10">
                  <span className="text-xs font-bold text-slate-400">Option {idx + 1}</span>
                  {isSelected && (
                    <div className="w-6 h-6 rounded-full bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a] text-black flex items-center justify-center">
                      <Check className="w-4 h-4 font-bold" />
                    </div>
                  )}
                </div>
                <div className="relative z-10 mt-2">
                  <h2 className="text-xl font-bold leading-none mb-1 text-white">{text}</h2>
                </div>
              </div>
            );
          })}
        </div>

        <footer className="p-6 bg-[#050505] border-t border-white/10">
          <button
            onClick={onActivate}
            className="w-full py-4 rounded-xl bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a] hover:brightness-110 text-black font-black text-lg transition-all transform"
          >
            Launch Poll to Audience
          </button>
        </footer>
      </div>
    </div>
  );
}