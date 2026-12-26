import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Doline School",
  description: "Pupils, registers, marks, report cards and fees for Ugandan nursery and primary schools.",
};
export const viewport: Viewport = { themeColor: "#1F3B57" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
