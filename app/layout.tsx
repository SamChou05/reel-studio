import type { Metadata } from 'next';
export const metadata: Metadata = {
  title: 'Reel Studio',
  description: 'Turn a shared video into a draft for one of your accounts.',
};
export default function RootLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <html lang="en"><body style={{margin: 0}}>{children}</body></html>;
}
