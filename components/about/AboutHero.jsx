'use client';

export default function AboutHero() {
  return (
    <header className="relative overflow-hidden pt-20 pb-32 lg:pt-32 lg:pb-48 bg-[#0F0F10]">
      <div className="absolute inset-0 z-0">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-[#ff6a00]/10 rounded-full blur-[128px]"></div>
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-amber-500/10 rounded-full blur-[128px]"></div>
        <div 
          className="w-full h-full opacity-20 mix-blend-overlay bg-cover bg-center"
          style={{ backgroundImage: 'url("https://images.unsplash.com/photo-1459749411177-3c0714b62437?q=80&w=2070&auto=format&fit=crop")' }}
        ></div>
      </div>
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight text-white mb-6">
            One place for the whole show, <span className="text-[#ffb000]">from the ticket to the last cue</span>
        </h1>
        <p className="mt-4 max-w-2xl mx-auto text-xl text-slate-300">
            Fans find a show and vote on the encore. Artists build the setlist and send their tech rider. Organizers sell the tickets, and the crew turns the rider into a lighting patch.
        </p>
      </div>
    </header>
  );
}