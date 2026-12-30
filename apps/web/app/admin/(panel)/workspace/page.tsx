"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Old links named a tab by its permission after the hash.
const pages: Record<string, string> = {
  "catalogue.read": "/admin/library",
  "homepage.edit": "/admin/homepage",
  "plans.manage": "/admin/plans",
  "subscriber.read": "/admin/subscribers",
  "staff.roles.manage": "/admin/staff",
};

export default function Page() {
  const router = useRouter();
  useEffect(() => {
    router.replace(pages[location.hash.slice(1)] ?? "/admin/overview");
  }, [router]);
  return <p role="status">Opening…</p>;
}
