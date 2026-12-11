import RoleShell from '@/components/shell/RoleShell';
import { crewHeadFont, crewBodyFont } from '../fonts';

// every crew page: the shared menu on the left (components/shell/RoleSidebar.jsx), in the crew's type (Anton, IBM Plex Sans)
export default function Layout({ children }) {
    return (
        <div className={`${crewHeadFont.variable} ${crewBodyFont.variable} crew-type contents`}>
            <RoleShell role="production">{children}</RoleShell>
        </div>
    );
}
