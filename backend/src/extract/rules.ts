import type { Mail } from '../mail/parse.ts'
import { addDays, parseDayMonth, parseLongDate } from './dates.ts'
import type { Status } from 'shared'
import type { Extraction, ParcelUpdate } from './types.ts'

type Rule = (mail: Mail) => Extraction

const UNRECOGNIZED: Extraction = { kind: 'unrecognized' }
const ignored = (reason: string): Extraction => ({ kind: 'ignored', reason })
const parcel = (update: Omit<ParcelUpdate, 'kind' | 'direction'>): ParcelUpdate => ({
  kind: 'parcel',
  direction: 'incoming',
  ...update,
})
const outgoing = (update: Omit<ParcelUpdate, 'kind' | 'direction'>): ParcelUpdate => ({
  ...parcel(update),
  direction: 'outgoing',
})

const first = (pattern: RegExp, text: string) => pattern.exec(text)?.[1]?.trim().slice(0, 120) || undefined
const all = (mail: Mail) => `${mail.subject} ${mail.text}`

const CHRONOPOST_NUMBER = /\b([A-Z]{2}\d{9}[A-Z]{2})\b/
const CAINIAO_NUMBER = /\b(DO[A-Z]{2}\d{13}[A-Z]{2})\b/
const COLISSIMO_NUMBER = /\b(\d[A-Z]\d{11})\b/

const cainiao: Rule = (mail) => {
  // Support threads quote older mails, so their content says nothing new.
  if (/^re\s*:/i.test(mail.subject)) return ignored('échange avec le SAV')
  const trackingNumber = first(CAINIAO_NUMBER, all(mail))
  if (!trackingNumber) return UNRECOGNIZED
  const base = { carrier: 'cainiao', trackingNumber } as const
  if (/livraison réussie/i.test(mail.subject)) return parcel({ ...base, status: 'delivered', description: 'Livré' })
  if (/[ée]chec de livraison/i.test(mail.subject)) {
    return parcel({ ...base, status: 'exception', description: 'Échec de livraison, nouvelle tentative prévue' })
  }
  if (/arrivé à la station/i.test(mail.subject)) {
    return parcel({ ...base, status: 'in_transit', description: 'Arrivé dans le pays de destination' })
  }
  if (/confirmation de l'adresse/i.test(mail.subject)) {
    const hours = Number(first(/délai de (\d+) heures/i, mail.text) ?? 0)
    return parcel({
      ...base,
      status: 'exception',
      description: 'Adresse à confirmer auprès de Cainiao',
      action: { type: 'address', ...(hours > 0 && { deadline: addDays(mail.date, hours / 24) }) },
    })
  }
  return UNRECOGNIZED
}

const aliexpress: Rule = (mail) => {
  const params = mail.urls.map((url) => URL.parse(url)?.searchParams)
  const fromUrl = params.map((p) => p?.get('tradeOrderId')).find((v) => /^\d{12,20}$/.test(v ?? ''))
  const trackingNumber = first(CAINIAO_NUMBER, all(mail))
  const orderNumber = first(/commande (\d{12,20})/i, all(mail)) ?? fromUrl ?? undefined
  if (!trackingNumber && !orderNumber) return UNRECOGNIZED
  const steps: [RegExp, Status, string][] = [
    [/dédouanement export commencé/i, 'customs', 'Dédouanement export en cours'],
    [/dédouanement export effectué/i, 'in_transit', 'Dédouanement export terminé'],
    [/quitté la région de départ/i, 'in_transit', 'A quitté le pays de départ'],
    [/collectée par le transporteur/i, 'in_transit', 'Pris en charge par le transporteur'],
    [/reçue par le centre de tri/i, 'in_transit', 'Arrivé au centre de tri de départ'],
  ]
  const step = steps.find(([pattern]) => pattern.test(mail.subject))
  if (!step) return UNRECOGNIZED
  return parcel({
    ...(trackingNumber && { carrier: 'cainiao' as const, trackingNumber }),
    merchant: 'AliExpress',
    orderNumber,
    label: first(/Détails du colis[ .]*(.+?)(?:\.{3}| x\d)/i, mail.text),
    status: step[1],
    description: step[2],
  })
}

const chronopost: Rule = (mail) => {
  if (/enquete/.test(mail.from)) return ignored('enquête de satisfaction')
  const trackingNumber = first(CHRONOPOST_NUMBER, all(mail))
  if (!trackingNumber) return UNRECOGNIZED
  const base = {
    carrier: 'chronopost',
    trackingNumber,
    merchant: first(/expédié par (.+?) est (?:en|prêt)/i, mail.text),
  } as const
  if (/preuve de dépôt/i.test(mail.subject)) return outgoing({ ...base, status: 'in_transit', description: 'Colis déposé' })
  if (/en cours de livraison/i.test(mail.subject)) {
    return parcel({ ...base, status: 'out_for_delivery', description: 'En cours de livraison' })
  }
  if (/est en chemin/i.test(mail.subject)) return parcel({ ...base, status: 'in_transit', description: 'En chemin' })
  if (/décaler sa livraison/i.test(mail.text)) {
    return parcel({ ...base, status: 'in_transit', description: 'Livraison décalée' })
  }
  return UNRECOGNIZED
}

const pickup: Rule = (mail) => {
  const trackingNumber = first(/Numéro de colis ([A-Z0-9]{10,20})\b/i, mail.text)
  if (!trackingNumber) return UNRECOGNIZED
  const base = {
    carrier: 'chronopost',
    trackingNumber,
    merchant: first(/Expéditeur (.+?) Statut/i, mail.text),
  } as const
  if (/a été retiré/i.test(mail.subject)) return parcel({ ...base, status: 'delivered', description: 'Retiré en relais' })
  const deadline = parseLongDate(first(/jusqu'au (\d{1,2}(?:er)? \p{L}+ \d{4})/iu, mail.text))
  if (!deadline) return UNRECOGNIZED
  const locker = /Identifiant ?: ?(\d+) Code d'ouverture ?: ?(\d+)/i.exec(mail.text)
  return parcel({
    ...base,
    status: 'available_for_pickup',
    description: 'Disponible en relais Pickup',
    action: {
      type: 'pickup',
      deadline,
      place: first(/(?:au relais|devant le lecteur de la) (.+?)\. /i, mail.text),
      code: locker ? `${locker[1]} / ${locker[2]}` : first(/code de retrait suivant au commerçant ?: ?(\d+)/i, mail.text),
    },
  })
}

const mondialRelay: Rule = (mail) => {
  if (/souhaite vous envoyer un colis|destinataire a saisi ses coordonnées/i.test(mail.subject)) {
    return ignored("préparation d'envoi, sans colis")
  }
  const trackingNumber = first(/colis(?: [\p{L}\d .'-]{1,40}?)? ?n°\s?(\d{8})\b/iu, mail.text) ?? first(/colis (\d{8})\b/i, mail.subject)
  if (!trackingNumber) return UNRECOGNIZED
  const base = { carrier: 'mondialrelay', trackingNumber } as const
  if (/confirmation de commande/i.test(mail.subject)) return outgoing({ ...base, status: 'announced', description: 'Envoi préparé' })
  if (/entre de bonnes mains/i.test(mail.subject)) return outgoing({ ...base, status: 'in_transit', description: 'Colis déposé' })
  if (/prend la route/i.test(mail.subject)) return parcel({ ...base, status: 'in_transit', description: 'Pris en charge' })
  if (/où vous livrer/i.test(mail.subject)) {
    return parcel({ ...base, status: 'in_transit', description: 'Point de retrait de secours demandé' })
  }
  if (/est disponible/i.test(mail.subject)) {
    const details = /CODE DE RETRAIT (\w+) .*?(?:LOCKER|POINT RELAIS\S*) (.+?) RETRAIT JUSQU'AU (\d{1,2}\/\d{1,2})/i.exec(mail.text)
    return parcel({
      ...base,
      merchant: first(/votre colis (\p{L}[\p{L}\d .'-]{0,40}?) ?n°/iu, mail.text),
      status: 'available_for_pickup',
      description: 'Disponible au point de retrait',
      action: {
        type: 'pickup',
        code: details?.[1],
        place: details?.[2]?.slice(0, 120),
        deadline: parseDayMonth(details?.[3], mail.date),
      },
    })
  }
  return UNRECOGNIZED
}

const dhl: Rule = (mail) => {
  const waybill = /(?:bordereau N°\.?|envoi DHL Express) ?(\d{10})\b(?: de (.+?)(?= est | va | a été | aujourd'hui | dans un |\. ))?/i.exec(mail.text)
  const trackingNumber = waybill?.[1] ?? first(/\b(?:waybill number|bordereau N°\.?|Waybill No\.?) ?(\d{10})\b/i, mail.text)
  if (!trackingNumber) return UNRECOGNIZED
  const base = { carrier: 'dhl', trackingNumber, merchant: waybill?.[2]?.slice(0, 120) } as const
  const amount = first(/(EUR \d+(?:[.,]\d{2})?)/, mail.text)
  if (/paiement des droits de douane/i.test(mail.subject)) {
    return parcel({ ...base, status: 'customs', description: 'Droits de douane à payer', action: { type: 'customs', amount } })
  }
  if (/reçu du paiement/i.test(mail.subject)) {
    return parcel({ ...base, description: 'Droits de douane payés', resolves: 'customs' })
  }
  if (/envoi disponible pour retrait/i.test(mail.text)) {
    return parcel({
      ...base,
      status: 'available_for_pickup',
      description: 'Disponible au point de retrait',
      action: {
        type: 'pickup',
        // The mail only says "within the next seven calendar days".
        deadline: /sept jours calendaires/i.test(mail.text) ? addDays(mail.date, 7) : undefined,
        place: first(/DÉTAILS DU POINT DE RETRAIT.*?\blocker ((?:(?!\blocker\b)[^()]){2,60}\([^)]{1,40}\))/i, mail.text),
      },
    })
  }
  if (/n'avons pas pu vous livrer/i.test(mail.text)) {
    return parcel({ ...base, status: 'exception', description: 'Livraison manquée, destinataire absent' })
  }
  if (/livraison est pr[ée]vue pour aujourd'hui/i.test(mail.text)) {
    return parcel({ ...base, status: 'out_for_delivery', description: "Livraison prévue aujourd'hui" })
  }
  if (/en cours d'acheminement|serez absent lors de la livraison/i.test(mail.text)) {
    return parcel({ ...base, status: 'in_transit', description: "En cours d'acheminement" })
  }
  if (/collect from service point/i.test(mail.text)) {
    return parcel({ ...base, status: 'in_transit', description: 'Livraison en point de retrait demandée' })
  }
  return UNRECOGNIZED
}

const amazon: Rule = (mail) => {
  const orderNumber = first(/\b(\d{3}-\d{7}-\d{7})\b/, all(mail))
  // The body lists every step of the order, so only the subject tells the current one.
  const steps: [RegExp, Status, string][] = [
    [/^commandé/i, 'announced', 'Commandé'],
    [/^expédié/i, 'in_transit', 'Expédié'],
    [/^en cours de livraison/i, 'out_for_delivery', 'En cours de livraison'],
    [/^livré/i, 'delivered', 'Livré'],
  ]
  const step = steps.find(([pattern]) => pattern.test(mail.subject))
  if (!orderNumber || !step) return UNRECOGNIZED
  return parcel({
    merchant: 'Amazon',
    orderNumber,
    label: first(/["«“] ?(.+?)(?:\.{3}|…)? ?["»”]/, mail.subject),
    status: step[1],
    description: step[2],
  })
}

const joybuy: Rule = (mail) => {
  const orderNumber = first(/commande ?(?:n°|#|:)? ?(\d{12,22})\b/i, all(mail))
  if (!orderNumber) return UNRECOGNIZED
  const base = { merchant: 'Joybuy', orderNumber }
  if (/est confirmée/i.test(mail.subject)) return parcel({ ...base, status: 'announced', description: 'Commandé' })
  if (/en cours de livraison/i.test(mail.text)) {
    return parcel({ ...base, status: 'out_for_delivery', description: 'En cours de livraison' })
  }
  return UNRECOGNIZED
}

const cdiscount: Rule = (mail) => {
  const trackingNumber = first(COLISSIMO_NUMBER, all(mail))
  if (!trackingNumber || !/est en route/i.test(mail.subject)) return UNRECOGNIZED
  return parcel({ carrier: 'colissimo', trackingNumber, merchant: 'Cdiscount', status: 'in_transit', description: 'Expédié' })
}

const RULES: [domain: string, rule: Rule][] = [
  ['cainiao.com', cainiao],
  ['aliexpress.com', aliexpress],
  ['chronopost.fr', chronopost],
  ['pickup.fr', pickup],
  ['mondialrelay.fr', mondialRelay],
  ['dhl.com', dhl],
  ['amazon.fr', amazon],
  ['joybuy.com', joybuy],
  ['servicenotification.net', cdiscount],
  ['laposte.info', () => ignored('enquête de satisfaction')],
  ['worldpay.com', () => ignored('reçu de paiement')],
]

export function extract(mail: Mail, ownAddress: string): Extraction {
  if (mail.from === ownAddress.toLowerCase()) return ignored('envoyé par moi')
  const rule = RULES.find(([domain]) => mail.domain === domain || mail.domain.endsWith(`.${domain}`))
  return rule ? rule[1](mail) : UNRECOGNIZED
}
