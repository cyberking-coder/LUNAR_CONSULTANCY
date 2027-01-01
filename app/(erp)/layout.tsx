import { redirect } from "next/navigation";
import { MaterialsProvider } from "@/components/materials";
import { NoAccess } from "@/components/no-access";
import { ProfileProvider } from "@/components/providers";
import { currentProfile } from "@/lib/auth";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const profile = await currentProfile();
  if (!profile?.role) return <NoAccess loginId={profile?.login_id} />;
  if (profile.role === "Operator") redirect("/tracker");
  return <ProfileProvider value={profile}><MaterialsProvider>{children}</MaterialsProvider></ProfileProvider>;
}
