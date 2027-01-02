import { FieldNav } from "@/components/field-nav";
import { MaterialsProvider } from "@/components/materials";
import { NoAccess } from "@/components/no-access";
import { ProfileProvider } from "@/components/providers";
import { UnregisteredAlert } from "@/components/unregistered-alert";
import { currentProfile } from "@/lib/auth";

export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const profile = await currentProfile();
  if (!profile?.role || !profile.company_id) return <NoAccess loginId={profile?.login_id} />;
  return (
    <ProfileProvider value={profile}>
      <MaterialsProvider><div className="mx-auto max-w-lg px-4 pb-12"><FieldNav />{children}</div><UnregisteredAlert /></MaterialsProvider>
    </ProfileProvider>
  );
}
