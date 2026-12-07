/**
 * Fallback de https://imsports.app/join/CODIGO.
 *
 * Si el iPhone tiene IM SPORTS, el Universal Link (AASA, path /join/*) abre
 * la app y esta página no llega a cargar. La ven quienes no tienen la app,
 * quienes pegan el enlace en el navegador, y Android (sin ficha en Play).
 *
 * El código solo se pinta si es alfanumérico: nunca se interpola el segmento
 * crudo en el HTML ni en el deep link.
 */
import type { Metadata } from 'next';
import styles from './join.module.css';

const APP_STORE_URL = 'https://apps.apple.com/app/id6761868170';
const CODE_RE = /^[A-Za-z0-9]{1,64}$/;

interface Props {
  params: { code: string };
}

function readInviteCode(raw: string | undefined): string | null {
  if (!raw || !CODE_RE.test(raw)) return null;
  return raw.toUpperCase();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const code = readInviteCode(params.code);
  const title = 'Te invitaron a un grupo — IM SPORTS';
  const description =
    'Toca para unirte al grupo, registrar partidos, competir en rankings y más.';
  const url = code ? `https://imsports.app/join/${code}` : 'https://imsports.app/join';

  return {
    title,
    description,
    openGraph: {
      title: '⚽ Te invitaron a un grupo en IM SPORTS',
      description,
      type: 'website',
      siteName: 'IM SPORTS',
      locale: 'es_CL',
      url,
      images: [{ url: 'https://imsports.app/og-invite.png', width: 1200, height: 630, alt: 'IM SPORTS' }],
    },
    twitter: {
      card: 'summary_large_image',
      title: '⚽ Te invitaron a un grupo en IM SPORTS',
      description: 'Toca para unirte al grupo y empezar a competir.',
      images: ['https://imsports.app/og-invite.png'],
    },
    other: {
      'apple-itunes-app': code
        ? `app-id=6761868170, app-argument=${url}`
        : 'app-id=6761868170',
    },
  };
}

export default function JoinPage({ params }: Props) {
  const code = readInviteCode(params.code);

  return (
    <main className={styles.main}>
      <div className={styles.card}>
        <div className={styles.logo}>
          <div className={styles.logoIcon}>IM</div>
          <div className={styles.logoText}>SPORTS</div>
        </div>

        <div className={styles.emoji} aria-hidden="true">⚽</div>

        {code ? <ValidInvite code={code} /> : <InvalidInvite />}
      </div>

      <p className={styles.footer}>
        <a href="https://imsports.app">imsports.app</a>
        {' — La plataforma donde tu grupo deportivo vive, compite y crece.'}
      </p>
    </main>
  );
}

function ValidInvite({ code }: { code: string }) {
  const deepLink = `imsports://join/${code}`;

  return (
    <>
      <h1 className={styles.title}>Te invitaron a un grupo</h1>
      <p className={styles.subtitle}>
        Únete para registrar partidos, competir en rankings, votar MVP y más.
      </p>

      <div className={styles.codeBox}>
        <div className={styles.codeLabel}>Código de invitación</div>
        <div className={styles.codeValue} id="invite-code" translate="no">
          {code}
        </div>
      </div>

      <p className={styles.instruction}>
        Si ya tienes la app, entra a <span className={styles.keep}>Grupos → Unirme</span> y pega el código.
      </p>

      <a className={styles.primary} href={deepLink}>
        Abrir en la app
      </a>
      <a className={styles.secondary} href={APP_STORE_URL}>
        Descargar en la App Store
      </a>
    </>
  );
}

function InvalidInvite() {
  return (
    <>
      <h1 className={styles.title}>Este enlace no es válido</h1>
      <p className={styles.subtitle}>
        El código de invitación solo puede tener letras y números. Pide que te reenvíen el enlace.
      </p>
      <a className={styles.secondary} href={APP_STORE_URL}>
        Descargar en la App Store
      </a>
    </>
  );
}
