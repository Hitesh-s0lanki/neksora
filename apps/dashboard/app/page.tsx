import Link from "next/link";
import { ArrowRight, BookOpen, Globe2, SlidersHorizontal, Users, ArrowUpRight, Layers3 } from "lucide-react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import styles from "./home.module.css";

function WorkspaceIllustration() {
  return (
    <div className={styles.visual} aria-hidden="true">
      <div className={styles.visualGrid} />
      <div className={styles.orbit} />
      <div className={styles.orbitInner} />
      <svg className={styles.connections} viewBox="0 0 560 520" fill="none">
        <path d="M280 255V137Q280 116 259 116H171M280 255H408Q429 255 429 276V336M280 255V374Q280 395 259 395H171" />
        <circle cx="280" cy="172" r="4" /><circle cx="374" cy="255" r="4" /><circle cx="280" cy="337" r="4" />
      </svg>
      <div className={styles.visualCaption}><span /> Your workspace, connected</div>
      <div className={`${styles.miniCard} ${styles.websiteCard}`}>
        <div className={styles.cardTop}><span className={styles.cardIcon}><Globe2 size={19} /></span><ArrowUpRight size={15} /></div>
        <strong>Websites</strong>
        <div className={styles.browserLines}><i /><i /><i /></div>
      </div>
      <div className={styles.hub}>
        <div className={styles.hubIcon}><img src="/brand/app-icon.svg" alt="" width={80} height={80} /></div>
        <span>neksora</span>
      </div>
      <div className={`${styles.miniCard} ${styles.collectionCard}`}>
        <div className={styles.cardTop}><span className={styles.cardIcon}><SlidersHorizontal size={19} /></span><span className={styles.connectedDot} /></div>
        <strong>Collection settings</strong>
        <div className={styles.settingLines}><i /><i /></div>
      </div>
      <div className={`${styles.miniCard} ${styles.teamCard}`}>
        <div className={styles.cardTop}><span className={styles.cardIcon}><Users size={19} /></span><ArrowUpRight size={15} /></div>
        <strong>Team</strong>
        <div className={styles.avatars}><span>JL</span><span>AK</span><span>SM</span><span>+</span></div>
      </div>
      <div className={styles.visualFoot}><Layers3 size={14} /> Customer intelligence <span>All in one place</span></div>
    </div>
  );
}

export default function HomePage() {
  return (
    <div className={styles.page}>
      <a href="#main-content" className={styles.skipLink}>Skip to content</a>
      <header className={styles.header}>
        <nav aria-label="Main navigation" className={styles.nav}>
          <Brand className={styles.brand} />
          <div className={styles.navActions}>
            <Link href="/docs" className={styles.docsLink}>Documentation <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Button asChild variant="outline" className={styles.headerButton}><Link href="/app">Open workspace <ArrowRight aria-hidden="true" /></Link></Button>
          </div>
        </nav>
      </header>
      <main id="main-content" className={styles.main}>
        <div className={styles.hero}>
          <div className={styles.eyebrow}><span className={styles.eyebrowMark}><Layers3 size={14} aria-hidden="true" /></span> Customer intelligence</div>
          <h1>Customer<br />intelligence<br /><span>starts here.</span></h1>
          <p>A home for your websites, collection settings, and team.</p>
          <div className={styles.actions}>
            <Button asChild size="lg" className={styles.primaryButton}><Link href="/app">Open workspace <ArrowRight aria-hidden="true" /></Link></Button>
            <Button asChild variant="outline" size="lg" className={styles.secondaryButton}><Link href="/docs"><BookOpen aria-hidden="true" /> Read the docs</Link></Button>
          </div>
          <div className={styles.signIn}>Already have a workspace? <Link href="/sign-in">Sign in <ArrowUpRight size={13} aria-hidden="true" /></Link></div>
        </div>
        <WorkspaceIllustration />
      </main>
      <footer className={styles.footer}>
        <span className={styles.footerBrand}>neksora<span> / </span> Customer intelligence starts here.</span>
        <div className={styles.footerTopics}><span>Websites</span><i /><span>Collection</span><i /><span>Team</span></div>
      </footer>
    </div>
  );
}
