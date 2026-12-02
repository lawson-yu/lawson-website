import { BriefcaseBusiness, Camera, Code2, Link2, Video } from "lucide-react";
import { siGithub, siGoogle, siX } from "simple-icons";

const genericIcons = { code: Code2, work: BriefcaseBusiness, camera: Camera, video: Video, link: Link2 };
const brandIcons = { github: siGithub, x: siX, google: siGoogle };

export function SocialIcon({ icon, size = 16 }: { icon: string; size?: number }) {
  if (icon in brandIcons) {
    const brand = brandIcons[icon as keyof typeof brandIcons];
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><path d={brand.path} /></svg>;
  }
  const Icon = genericIcons[icon as keyof typeof genericIcons] ?? Link2;
  return <Icon aria-hidden="true" size={size} />;
}
