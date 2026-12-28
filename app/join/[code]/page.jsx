import PhoneStrobe from '@/components/room/PhoneStrobe';

export const metadata = {
    title: 'Join the show · StageVerse',
    robots: { index: false, follow: false },
};

// A phone joining a show's room (no login): scanned from the QR code on the host's screen
export default async function JoinPage({ params }) {
    const { code } = await params;
    return <PhoneStrobe code={code} />;
}
