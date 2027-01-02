import { MaterialsProvider } from "@/components/materials";
import { NoAccess } from "@/components/no-access";
import { ProfileProvider } from "@/components/providers";
import { UnregisteredAlert } from "@/components/unregistered-alert";
import { currentProfile } from "@/lib/auth";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const profile = await currentProfile();
  if (!profile?.role || !profile.company_id) return <NoAccess loginId={profile?.login_id} />;
  return <ProfileProvider value={profile}><MaterialsProvider>{children}<UnregisteredAlert /></MaterialsProvider></ProfileProvider>;
}
