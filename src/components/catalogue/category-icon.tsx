import { Activity, AudioLines, Box, Code2, Database, Eye, Gamepad2, Ruler, ScanLine } from "lucide-react";

const ICONS = { imaging: ScanLine, audio: AudioLines, interior: Ruler, cad: Box, video: Eye, game: Gamepad2, code: Code2, enterprise: Database, other: Activity };

function categoryKey(category: string): keyof typeof ICONS {
  const c = category.toLowerCase();
  if (c.includes("imaging") || c.includes("medical") || c.includes("health")) return "imaging";
  if (c.includes("audio") || c.includes("speech") || c.includes("voice")) return "audio";
  if (c.includes("interior") || c.includes("architect")) return "interior";
  if (c.includes("cad") || c.includes("3d")) return "cad";
  if (c.includes("ego") || c.includes("video") || c.includes("robot")) return "video";
  if (c.includes("game")) return "game";
  if (c.includes("code")) return "code";
  if (c.includes("enterprise") || c.includes("operations")) return "enterprise";
  return "other";
}

/** A recognisable icon per catalogue category; anything unknown gets a neutral one. */
export function CategoryIcon({ category, className }: { category: string; className?: string }) {
  const Icon = ICONS[categoryKey(category)];
  return <Icon className={className} />;
}
