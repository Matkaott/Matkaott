import type { ReactNode } from "react";
import Shell from "../ui/Shell";

export const metadata = { title: { template: "%s · Matka staff", default: "Matka staff" } };

export default function Layout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}
