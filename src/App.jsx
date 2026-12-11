import { useEffect, useMemo, useState } from 'react';
import { VStack, HStack } from '@astryxdesign/core/Layout';
import { Center } from '@astryxdesign/core/Center';
import { Section } from '@astryxdesign/core/Section';
import { Grid } from '@astryxdesign/core/Grid';
import { Card } from '@astryxdesign/core/Card';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import { Icon } from '@astryxdesign/core/Icon';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Badge } from '@astryxdesign/core/Badge';
import { Divider } from '@astryxdesign/core/Divider';
import { Banner } from '@astryxdesign/core/Banner';
import { Token } from '@astryxdesign/core/Token';
import { Link } from '@astryxdesign/core/Link';
import {
  ClockIcon,
  CalendarDaysIcon,
  ChatBubbleLeftRightIcon,
  CheckCircleIcon,
  MapPinIcon,
  WrenchScrewdriverIcon,
  TruckIcon,
} from '@heroicons/react/24/outline';

// Lee la respuesta como texto y recién ahí la parsea: si el servidor o la
// plataforma devuelven HTML/texto (error 502, página de error), r.json()
// tiraría "JSON.parse: unexpected character..." crudo en la pantalla.
async function parseApiResponse(r, fallbackError) {
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    console.error('Respuesta no-JSON de la API:', r.status, text.slice(0, 200));
    throw new Error(fallbackError);
  }
}

const WHATSAPP_YAINSUMOS = '5492235188130'; // YaInsumos · Mar del Plata
const REASONS = [
  'La compu no anda',
  'Red / WiFi',
  'Impresoras e insumos',
  'Mantenimiento / limpieza',
  'Otro',
];

const toISODateLocal = (d) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Próximos días hábiles (lunes a viernes), como muestra la web de YaInsumos.
function nextBusinessDays(count = 10) {
  const days = [];
  const d = new Date();
  while (days.length < count) {
    const day = d.getDay();
    if (day !== 0 && day !== 6) {
      days.push({
        iso: toISODateLocal(d),
        weekday: d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', ''),
        day: d.getDate(),
        month: d.toLocaleDateString('es-AR', { month: 'short' }).replace('.', ''),
      });
    }
    d.setDate(d.getDate() + 1);
  }
  return days;
}

function formatPrettyDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function whatsappLink(booking) {
  const msg = [
    'Hola YaInsumos, acabo de reservar una visita técnica desde la web:',
    '',
    `• Nombre: ${booking.name}`,
    `• Fecha y hora: ${formatPrettyDate(booking.date)} a las ${booking.time} hs`,
    `• Dirección: ${booking.address}`,
    `• Motivo: ${booking.reason}`,
    booking.details ? `• Detalle: ${booking.details}` : null,
    '',
    '¿Me lo confirmás? ¡Gracias!',
  ]
    .filter(Boolean)
    .join('\n');
  return `https://wa.me/${WHATSAPP_YAINSUMOS}?text=${encodeURIComponent(msg)}`;
}

const PERKS = [
  {
    icon: ClockIcon,
    title: '30 minutos',
    description: 'La visita dura media hora. Si hace falta más tiempo, lo combinamos ahí.',
    variant: 'green',
  },
  {
    icon: CalendarDaysIcon,
    title: 'Lunes a viernes, 10 a 18 hs',
    description: 'Elegí el día y el horario que te quede cómodo dentro de ese horario.',
    variant: 'cyan',
  },
  {
    icon: ChatBubbleLeftRightIcon,
    title: 'Confirmamos por WhatsApp',
    description: 'Te escribimos al número que nos dejes para confirmar la visita.',
    variant: 'teal',
  },
  {
    icon: TruckIcon,
    title: 'Insumos a domicilio',
    description: '¿Te quedaste sin tinta? Pedinos el cartucho o el accesorio y te lo llevamos.',
    variant: 'yellow',
    cta: {
      label: 'Pedir por WhatsApp',
      href: `https://wa.me/${WHATSAPP_YAINSUMOS}?text=${encodeURIComponent(
        'Hola YaInsumos, quiero pedir insumos a domicilio. ¿Me pasás precios?',
      )}`,
    },
  },
];

export default function App() {
  const days = useMemo(() => nextBusinessDays(10), []);
  const [date, setDate] = useState(days[0]?.iso || '');
  const [slots, setSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [mode, setMode] = useState(null);
  const [time, setTime] = useState('');

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [honeypot, setHoneypot] = useState(''); // anti-bots: ningún humano lo completa

  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [confirmation, setConfirmation] = useState(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setMode(d.mode))
      .catch(() => setMode('demo'));
  }, []);

  useEffect(() => {
    if (!date) return;
    setSlotsLoading(true);
    setSlotsError('');
    setTime('');
    fetch(`/api/availability?date=${date}`)
      .then(async (r) => {
        const data = await parseApiResponse(
          r,
          'No pudimos cargar los horarios. Probá de nuevo en un rato o escribinos por WhatsApp.',
        );
        if (!r.ok) throw new Error(data.error || 'No pudimos cargar los horarios.');
        setSlots(data.slots);
        setMode(data.mode);
      })
      .catch((e) => setSlotsError(e.message))
      .finally(() => setSlotsLoading(false));
  }, [date]);

  const phoneDigits = phone.replace(/\D/g, '');
  const errors = touched
    ? {
        name: name.trim().length < 3 ? 'Ingresá tu nombre y apellido.' : undefined,
        phone:
          phoneDigits.length < 10 || phoneDigits.length > 15
            ? 'Ingresá un WhatsApp válido, con código de área (ej.: 223 512 3456).'
            : undefined,
        address:
          address.trim().length < 8
            ? 'Ingresá la dirección completa: calle, altura y barrio.'
            : undefined,
        reason: !reason ? 'Elegí el motivo de la visita.' : undefined,
        time: !time ? 'Elegí un horario.' : undefined,
      }
    : {};

  const booking = { name: name.trim(), phone: phone.trim(), address: address.trim(), reason, details: details.trim(), date, time };

  async function handleSubmit() {
    setTouched(true);
    setServerError('');
    if (name.trim().length < 3 || phoneDigits.length < 10 || phoneDigits.length > 15 ||
        address.trim().length < 8 || !reason || !time) {
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...booking, website: honeypot }),
      });
      const data = await parseApiResponse(
        res,
        'No pudimos guardar el turno. Probá de nuevo o escribinos por WhatsApp.',
      );
      if (!res.ok) throw new Error(data.error || 'No pudimos guardar el turno.');
      setConfirmation(data.booking);
    } catch (e) {
      setServerError(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  function resetAll() {
    setConfirmation(null);
    setName(''); setPhone(''); setAddress(''); setReason(''); setDetails(''); setTime('');
    setTouched(false); setServerError('');
  }

  return (
    <Center role="main" axis="horizontal">
      <VStack hAlign="center" width="100%" padding={4}>
        <Section width="100%" maxWidth={1120} padding={6} paddingBlock={10} variant="section">
          <VStack gap={6}>
            {/* Encabezado */}
            <VStack gap={3} hAlign="center">
              <img
                src="/logo-yainsumos.png"
                alt="YaInsumos — soluciones informáticas"
                style={{
                  height: '76px',
                  width: 'auto',
                  display: 'block',
                  borderRadius: '12px',
                }}
              />
              <HStack gap={2} wrap="wrap" hAlign="center">
                <Badge label="Mar del Plata" variant="green" />
                <Badge label="Visitas técnicas" variant="green" />
                <Badge label="Insumos a domicilio" variant="green" />
              </HStack>
              <Heading level={1} type="display-1" weight="bold" justify="center">
                Reservá tu visita técnica
              </Heading>
              <VStack gap={1} hAlign="center">
                <Text type="large" color="secondary" justify="center">
                  ¿Te quedaste sin tinta, la compu no anda, el WiFi se corta o la impresora no
                  imprime?
                </Text>
                <Text type="large" weight="semibold" color="accent" justify="center">
                  Elegí un horario de 30 minutos: te lo guardamos en la agenda y pasamos por tu
                  dirección.
                </Text>
              </VStack>
              <HStack gap={1} hAlign="center">
                <Icon icon={MapPinIcon} size="sm" color="accent" />
                <Text type="supporting" color="secondary">
                  El Cano 5898, Mar del Plata · Lun a Vie de 10 a 18 hs
                </Text>
              </HStack>
            </VStack>

            {confirmation ? (
              <VStack gap={5}>
                <Banner
                  status="success"
                  title="¡Listo! Tu turno quedó reservado."
                />
                <Card variant="green">
                  <VStack gap={3}>
                    <HStack gap={2}>
                      <Icon icon={CheckCircleIcon} size="lg" color="accent" />
                      <Heading level={2}>Resumen del turno</Heading>
                    </HStack>
                    <Text as="p">
                      <Text weight="bold">¿Cuándo?</Text>{' '}
                      {formatPrettyDate(confirmation.date)} a las {confirmation.time} hs (30 minutos)
                    </Text>
                    <Text as="p">
                      <Text weight="bold">¿Dónde?</Text> {confirmation.address}
                    </Text>
                    <Text as="p">
                      <Text weight="bold">¿Quién viene?</Text> {confirmation.name} · WhatsApp {confirmation.phone}
                    </Text>
                    <Text as="p">
                      <Text weight="bold">Motivo:</Text> {confirmation.reason}
                      {confirmation.details ? ` — ${confirmation.details}` : ''}
                    </Text>
                    <Text type="supporting" color="secondary">
                      Ya quedó agendado. Tocá el botón de abajo para avisarnos por WhatsApp así te lo
                      confirmamos al instante.
                    </Text>
                  </VStack>
                </Card>
                <VStack gap={3}>
                  <Button
                    label="Avisar por WhatsApp"
                    variant="primary"
                    size="lg"
                    width="100%"
                    href={whatsappLink(confirmation)}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                  <Button label="Reservar otro turno" variant="secondary" width="100%" onClick={resetAll} />
                </VStack>
              </VStack>
            ) : (
              <>
                {/* Ventajas */}
                <Grid columns={{ minWidth: 200, max: 4, repeat: 'fit' }} gap={4} width="100%">
                  {PERKS.map((perk) => (
                    <Card key={perk.title} variant={perk.variant}>
                      <VStack gap={3}>
                        <Icon icon={perk.icon} size="lg" color="accent" />
                        <VStack gap={1}>
                          <Text type="body" weight="bold">{perk.title}</Text>
                          <Text type="supporting" color="secondary">{perk.description}</Text>
                        </VStack>
                        {perk.cta && (
                          <Button
                            label={perk.cta.label}
                            variant="primary"
                            size="sm"
                            width="100%"
                            href={perk.cta.href}
                            target="_blank"
                            rel="noopener noreferrer"
                          />
                        )}
                      </VStack>
                    </Card>
                  ))}
                </Grid>

                {mode === 'demo' && (
                  <Banner
                    status="warning"
                    title="Modo demo: todavía no está conectado Google Calendar. Los turnos se guardan localmente para que puedas probar el circuito."
                  />
                )}
                {serverError && <Banner status="error" title={serverError} />}

                {/* 1 · Fecha y horario */}
                <VStack gap={4}>
                  <Heading level={2} color="accent">1. Elegí el día y el horario</Heading>
                  <HStack gap={2} wrap="wrap">
                    {days.map((d) => (
                      <Button
                        key={d.iso}
                        label={`${d.weekday} ${d.day} ${d.month}`}
                        variant={date === d.iso ? 'primary' : 'secondary'}
                        onClick={() => setDate(d.iso)}
                      />
                    ))}
                  </HStack>
                  <Text type="supporting" color="secondary">
                    {formatPrettyDate(date)} · Solo mostramos horarios con al menos 1 hora de anticipación.
                  </Text>
                  {slotsError && <Banner status="error" title={slotsError} />}
                  {slotsLoading ? (
                    <Text color="secondary">Buscando horarios disponibles…</Text>
                  ) : (
                    <Grid columns={{ minWidth: 96 }} gap={2}>
                      {slots.map((slot) => (
                        <Button
                          key={slot.time}
                          label={`${slot.time} hs`}
                          variant={time === slot.time ? 'primary' : 'secondary'}
                          isDisabled={!slot.available}
                          onClick={() => setTime(slot.time)}
                        />
                      ))}
                    </Grid>
                  )}
                  {errors.time && <Banner status="error" title={errors.time} />}
                </VStack>

                <Divider />

                {/* 2 · Tus datos */}
                <VStack gap={5}>
                  <Heading level={2} color="accent">2. Dejanos tus datos</Heading>
                  <Grid columns={{ minWidth: 300 }} gap={4}>
                    <TextInput
                      label="Nombre y apellido"
                      placeholder="Ej.: María González"
                      value={name}
                      onChange={(v) => setName(v)}
                      autoComplete="name"
                      width="100%"
                      description="Para dirigirnos a vos, con tu nombre y apellido como figura."
                      status={errors.name ? { type: 'error', message: errors.name } : undefined}
                    />
                    <TextInput
                      label="WhatsApp"
                      placeholder="Ej.: 223 512 3456"
                      type="tel"
                      inputMode="tel"
                      enterKeyHint="next"
                      value={phone}
                      onChange={(v) => setPhone(v)}
                      autoComplete="tel"
                      width="100%"
                      description="Con código de área. Sin 0 ni 15, lo normalizamos nosotros."
                      status={errors.phone ? { type: 'error', message: errors.phone } : undefined}
                    />
                    <TextInput
                      label="Dirección de la visita"
                      placeholder="Ej.: Rivadavia 1234, Mar del Plata"
                      value={address}
                      onChange={(v) => setAddress(v)}
                      autoComplete="street-address"
                      width="100%"
                      description="Calle, altura y barrio. Agregá el local si es comercio."
                      status={errors.address ? { type: 'error', message: errors.address } : undefined}
                    />
                  </Grid>
                </VStack>

                <Divider />

                {/* 3 · Motivo */}
                <VStack gap={4}>
                  <Heading level={2} color="accent">3. ¿Qué problema solucionamos?</Heading>
                  <VStack hAlign="center">
                    <HStack gap={2} wrap="wrap" hAlign="center">
                      {REASONS.map((r) => (
                        <Token
                          key={r}
                          label={r}
                          color={reason === r ? 'green' : 'default'}
                          onClick={() => setReason(r)}
                        />
                      ))}
                    </HStack>
                  </VStack>
                  {errors.reason && <Banner status="error" title={errors.reason} />}
                  <VStack hAlign="center">
                    <TextArea
                      label="Detalle (opcional)"
                      placeholder="Contanos un poco más: qué equipo es, qué error aparece, si es urgente…"
                      value={details}
                      onChange={(v) => setDetails(v)}
                      width="min(760px, 100%)"
                      rows={4}
                    />
                  </VStack>
                  <HStack gap={2}>
                    <Icon icon={WrenchScrewdriverIcon} size="sm" color="accent" />
                    <Text type="supporting" color="secondary">
                      Reparación y mantenimiento de equipos y redes, diagnósticos por escrito para
                      aseguradoras y atención a comercios y PyMEs.
                    </Text>
                  </HStack>
                </VStack>

                <Divider />

                {/* Confirmación */}
                {/* Honeypot: oculto para humanos, trampa para bots */}
                <input
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  style={{ display: 'none' }}
                />
                <VStack gap={3}>
                  {time && (
                    <Text type="body" justify="center">
                      Vas a reservar para el <Text weight="bold">{formatPrettyDate(date)}</Text> a las{' '}
                      <Text weight="bold">{time} hs</Text> (30 minutos).
                    </Text>
                  )}
                  <Button
                    label={submitting ? 'Reservando…' : 'Confirmar visita'}
                    variant="primary"
                    size="lg"
                    width="100%"
                    isLoading={submitting}
                    onClick={handleSubmit}
                  />
                  <Text type="supporting" color="secondary" justify="center">
                    Al confirmar, el turno se agenda y te llega la opción de avisarnos por WhatsApp.
                    Usamos tu nombre, WhatsApp y dirección únicamente para coordinar la visita; no los
                    compartimos con terceros.
                  </Text>
                </VStack>
              </>
            )}

            {/* Pie */}
            <Divider />
            <VStack gap={2} hAlign="center">
              <img
                src="/logo-yainsumos.png"
                alt="YaInsumos"
                style={{
                  height: '44px',
                  width: 'auto',
                  display: 'block',
                  borderRadius: '8px',
                }}
              />
              <Text type="supporting" color="secondary" justify="center">
                ¿Preferís hablar con una persona? Escribinos por{' '}
                <Link href={`https://wa.me/${WHATSAPP_YAINSUMOS}`} target="_blank" rel="noopener noreferrer" type="supporting">
                  WhatsApp al +54 9 223 5188130
                </Link>{' '}
                o pasá por el local: El Cano 5898, Mar del Plata.
              </Text>
              <Text type="supporting" color="secondary" justify="center">
                YaInsumos · Más de 20 años de experiencia nos avalan
              </Text>
              <Text type="supporting" color="secondary" justify="center">
                Creada por{' '}
                <Link href="https://giacatec.com.ar" target="_blank" rel="noopener noreferrer" type="supporting">
                  Giacatec
                </Link>
              </Text>
            </VStack>
          </VStack>
        </Section>
      </VStack>
    </Center>
  );
}
