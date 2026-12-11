'use client';

export default function VisionSection() {
  return (
    <section className="py-24 relative overflow-hidden bg-[#0F0F10]">
      <div className="absolute inset-0 bg-[#0F0F10]"></div>
      <div 
        className="absolute inset-0 opacity-[0.05]" 
        style={{ backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)', backgroundSize: '32px 32px' }}
      ></div>
      <div className="relative max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <span className="text-[#ffb000] font-bold text-sm mb-4 block">What comes next</span>
        <h2 className="text-3xl md:text-4xl font-extrabold text-white mb-8 leading-tight">
            The show on stage, <span className="text-[#ffb000]">on your screen too</span>.
        </h2>
        <p className="text-xl text-slate-300 mb-12 max-w-3xl mx-auto">
            Next: the artist&apos;s live console driving the 3D stage for fans at home, and the crew&apos;s real lighting patch shown on the rig before load-in.
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 border-t border-white/10 pt-12">
          {/* true facts about the project (the 3D stages, the demo shows, the cues on the lighting desk, the roles) */}
          <Stat number="4" label="Stages" />
          <Stat number="12" label="Demo shows" />
          <Stat number="173" label="Lighting cues" />
          <Stat number="4" label="Roles" />
        </div>
      </div>
    </section>
  );
}

function Stat({ number, label }) {
  return (
    <div>
      <div className="text-4xl font-bold text-white mb-1">{number}</div>
      <div className="text-sm text-slate-400 tracking-wide">{label}</div>
    </div>
  );
}