import {useEffect} from 'react';
import {Link} from 'react-router-dom';
import './support.css';

export const SUPPORT_WHATSAPP = '523315009731';
export const SUPPORT_WHATSAPP_LABEL = '+52 33 1500 9731';
export const SUPPORT_EMAIL = 'soporte@pide-ya.app';

const whatsappUrl = (text: string) => `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;

type Faq = [question: string, answer: string];
const groups: {id: string; title: string; intro: string; faqs: Faq[]}[] = [
  {
    id: 'clientes',
    title: 'Si pediste en PideYa',
    intro: 'Ten a la mano tu número de pedido. Lo ves en la app, en el detalle de tu pedido.',
    faqs: [
      ['¿Dónde veo cómo va mi pedido?', 'Abre la app y entra a tu pedido. Ahí ves en qué paso está y, cuando ya va en camino, la ubicación del repartidor en el mapa.'],
      ['Mi pedido llegó incompleto o con un problema', 'Escríbenos por WhatsApp con tu número de pedido y, si puedes, una foto. Lo revisamos con el negocio y te respondemos por el mismo medio.'],
      ['Quiero cancelar mi pedido', 'Escríbenos por WhatsApp lo antes posible con tu número de pedido. Revisamos con el negocio si todavía se puede cancelar.'],
      ['¿Cómo puedo pagar?', 'Por ahora, en efectivo al recibir tu pedido: el repartidor te cobra al entregar. El pago con tarjeta llegará pronto.'],
      ['Tengo una duda sobre un cobro', 'Mándanos tu número de pedido y la fecha del cobro por WhatsApp o por correo. Lo revisamos y te contestamos.'],
      ['No puedo entrar a mi cuenta', 'Puedes entrar con Google, con Apple (en iPhone) o con tu correo y contraseña. Si no recuerdas cómo te registraste, escríbenos con el correo de tu cuenta y te ayudamos.'],
    ],
  },
  {
    id: 'negocios',
    title: 'Si tienes un negocio',
    intro: 'Para negocios que ya venden en PideYa o que quieren sumarse.',
    faqs: [
      ['Quiero vender en PideYa', 'Llena la solicitud en nuestra página de inicio. Revisamos tu información y la cobertura de tu zona y te contactamos.'],
      ['Ya tengo cuenta y necesito ayuda', 'Escríbenos por WhatsApp con el nombre de tu negocio y lo que necesitas: pedidos, menú, horarios, repartidores o comisiones.'],
    ],
  },
  {
    id: 'repartidores',
    title: 'Si repartes con PideYa',
    intro: 'Los repartidores trabajan con el negocio que los registra.',
    faqs: [
      ['No puedo entrar a la app de repartidor', 'El negocio con el que trabajas te envía tu enlace de acceso. Pídele que te lo vuelva a mandar. Si el problema sigue, escríbenos por WhatsApp.'],
      ['La app no comparte mi ubicación', 'Revisa que la app tenga permiso de ubicación y que el GPS de tu teléfono esté encendido. Si sigue sin funcionar, escríbenos con el modelo de tu teléfono.'],
    ],
  },
];

export default function SupportPage() {
  useEffect(() => {
    document.title = 'Ayuda y soporte · PideYa';
    return () => { document.title = 'PideYa'; };
  }, []);

  return <div className="support-page">
    <header className="sp-header">
      <div className="sp-container sp-header-inner">
        <Link className="sp-brand" to="/" aria-label="PideYa, inicio"><img src="/landing/pideya-icon.png" alt="PideYa" width="1000" height="1000"/></Link>
        <Link className="sp-back" to="/">Ir al inicio</Link>
      </div>
    </header>

    <main className="sp-container">
      <section className="sp-hero" aria-labelledby="sp-title">
        <span className="sp-eyebrow">AYUDA Y SOPORTE</span>
        <h1 id="sp-title">¿En qué te <em>ayudamos?</em></h1>
        <p>Escríbenos y te atiende una persona del equipo PideYa. Para ir más rápido, incluye tu número de pedido o el nombre de tu negocio.</p>
      </section>

      <section className="sp-contact" aria-label="Formas de contacto">
        <a className="sp-card sp-card-primary" href={whatsappUrl('Hola, necesito ayuda con PideYa.')} target="_blank" rel="noreferrer">
          <span className="sp-card-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="26" height="26"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>
          </span>
          <span className="sp-card-body">
            <strong>WhatsApp</strong>
            <span>{SUPPORT_WHATSAPP_LABEL}</span>
            <small>La forma más rápida de resolver un pedido.</small>
          </span>
          <span className="sp-card-cta" aria-hidden="true">Escribir ↗</span>
        </a>
        <a className="sp-card" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Ayuda con PideYa')}`}>
          <span className="sp-card-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M3 6.5h18v11H3zM3.5 7l8.5 6.5L20.5 7"/></svg>
          </span>
          <span className="sp-card-body">
            <strong>Correo</strong>
            <span>{SUPPORT_EMAIL}</span>
            <small>Para facturas, temas de privacidad o casos que necesiten más detalle.</small>
          </span>
          <span className="sp-card-cta" aria-hidden="true">Enviar ↗</span>
        </a>
      </section>

      <nav className="sp-jump" aria-label="Temas de ayuda">
        {groups.map((group) => <a key={group.id} href={`#${group.id}`}>{group.title}</a>)}
      </nav>

      {groups.map((group) => <section className="sp-group" id={group.id} key={group.id} aria-labelledby={`${group.id}-title`}>
        <div className="sp-group-head">
          <h2 id={`${group.id}-title`}>{group.title}</h2>
          <p>{group.intro}</p>
        </div>
        <div className="sp-faqs">
          {group.faqs.map(([question, answer]) => <details key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>)}
        </div>
      </section>)}

      <section className="sp-group" aria-labelledby="sp-account-title">
        <div className="sp-group-head">
          <h2 id="sp-account-title">Tu cuenta y tus datos</h2>
          <p>Tú decides sobre tu información.</p>
        </div>
        <div className="sp-links">
          <Link to="/delete-account"><strong>Eliminar mi cuenta</strong><span>Desde la app en Perfil → Eliminar cuenta, o con el formulario web.</span></Link>
          <Link to="/aviso-privacidad"><strong>Aviso de Privacidad</strong><span>Qué datos usamos y para qué.</span></Link>
        </div>
      </section>
    </main>

    <footer className="sp-footer">
      <div className="sp-container">
        <span>© {new Date().getFullYear()} PideYa</span>
        <span>Mucho antojo. Muy de aquí.</span>
      </div>
    </footer>
  </div>;
}
