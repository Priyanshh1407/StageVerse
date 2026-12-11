'use client';

export default function OurStory() {
  return (
    <section className="py-20 bg-[#0F0F10] relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="lg:grid lg:grid-cols-2 lg:gap-16 items-center">
          <div className="relative mb-12 lg:mb-0">
            <div className="absolute -top-4 -left-4 w-24 h-24 border-t-4 border-l-4 border-[#ffb000] opacity-50"></div>
            <img 
              alt="Backstage view of a concert" 
              className="rounded-lg shadow-2xl w-full object-cover h-[500px] grayscale hover:grayscale-0 transition-all duration-500" 
              src="https://images.unsplash.com/photo-1501612780327-45045538702b?q=80&w=2070&auto=format&fit=crop"
            />
            <div className="absolute -bottom-4 -right-4 w-24 h-24 border-b-4 border-r-4 border-[#ffb000] opacity-50"></div>
          </div>
          <div>
            <div className="flex items-center gap-2 mb-4">
              <span className="h-px w-8 bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a]"></span>
              <span className="text-[#ffb000] font-bold text-sm">The idea</span>
            </div>
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-6">Why it exists</h2>
            <div className="prose prose-lg prose-invert text-slate-400">
              <p className="mb-6">
                A single concert runs on a pile of separate tools: a ticket app, a group chat about the setlist, a spreadsheet for the guestlist and a PDF rider the lighting crew reads the night before.
              </p>
              <p className="mb-6">
                StageVerse puts those pieces in one place. The fan, the artist, the organizer and the crew each get their own screens, and they all work from the same show.
              </p>
              <p>
                The homepage is the same idea at full size: a festival you can walk through, with lights that follow the song you pick.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}