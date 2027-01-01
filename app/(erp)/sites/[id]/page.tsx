import { SiteView } from "./site-view";

export default async function SitePage({ params }: { params: Promise<{ id: string }> }) {
  return <SiteView id={(await params).id} />;
}
