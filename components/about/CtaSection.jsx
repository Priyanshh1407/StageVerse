'use client';

import Link from 'next/link';

export default function CTASection() {
  return (
    <section className="py-20 bg-[#0F0F10]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <div className="bg-slate-900 rounded-lg p-12 relative overflow-hidden border border-white/10 shadow-2xl">
          <div className="absolute top-0 right-0 w-64 h-64 bg-[#ff6a00]/10 rounded-full blur-[80px]"></div>
          <h2 className="text-3xl font-bold text-white mb-6 relative z-10">Ready to join the Verse?</h2>
          <p className="text-slate-400 mb-8 max-w-xl mx-auto relative z-10">
              Discover upcoming events, follow your favorite artists, and never miss a beat. Join thousands of music lovers today.
          </p>
          <div className="flex flex-col sm:flex-row justify-center gap-4 relative z-10">
            <Link href="/signup" className="bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a] hover:brightness-110 text-black px-8 py-3 rounded-md font-bold text-lg transition-transform transform">
                  Create a free account
            </Link>
            <Link href="/explore" className="bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a] hover:brightness-110 text-black px-8 py-3 rounded-md font-bold text-lg transition-transform transform">
                  Explore events
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}