import { FieldNav } from "@/components/field-nav";
import { NoAccess } from "@/components/no-access";
import { ProfileProvider } from "@/components/providers";
import { currentProfile } from "@/lib/auth";

export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const profile = await currentProfile();
  if (!profile?.role) return <NoAccess loginId={profile?.login_id} />;
  return (
    <ProfileProvider value={profile}>
      <div className="mx-auto max-w-lg px-4 pb-12"><FieldNav />{children}</div>
    </ProfileProvider>
  );
}
