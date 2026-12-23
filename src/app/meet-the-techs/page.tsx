import type { Metadata } from "next";
import { MeetTheTechs } from "@/components/MeetTheTechs";

export const metadata: Metadata = {
  title: "Meet the Techs | MAPmobile",
  description:
    "Meet the mobile electronics technicians behind MAPmobile. Real technician profiles with photos and stories are coming soon.",
};

export default function MeetTheTechsPage() {
  return <MeetTheTechs />;
}
