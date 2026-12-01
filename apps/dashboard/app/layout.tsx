import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3001",
  ),
  title: { default: "neksora", template: "%s · neksora" },
  description: "Manage projects and access",
};
export const viewport: Viewport = { themeColor: "#4f46e5" };
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <ClerkProvider
          signInFallbackRedirectUrl="/app"
          signUpFallbackRedirectUrl="/app"
          afterSignOutUrl="/"
          appearance={{
            theme: shadcn,
            variables: {
              colorPrimary: "#4f46e5",
              colorBackground: "#ffffff",
              colorForeground: "#292932",
              colorMutedForeground: "#626270",
              borderRadius: "0.625rem",
              fontFamily:
                "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
            },
            options: {
              logoImageUrl: "/brand/logo-dark.svg",
              logoLinkUrl: "/",
              animations: false,
            },
          }}
        >
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
