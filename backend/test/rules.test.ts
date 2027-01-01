// Fixtures reproduce the wording of real mails with made-up names, numbers and codes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extract } from '../src/extract/rules.ts'
import type { ParcelUpdate } from '../src/extract/types.ts'
import type { Mail } from '../src/mail/parse.ts'

const ME = 'me@example.com'
const mail = (from: string, subject: string, text = '', urls: string[] = []): Mail => ({
  messageId: '<1@test>',
  date: new Date('2026-12-16T10:00:00Z'),
  from,
  domain: from.split('@')[1]!,
  subject,
  text,
  urls,
  authenticated: true,
})
function parcel(...args: Parameters<typeof mail>): ParcelUpdate {
  const result = extract(mail(...args), ME)
  assert.equal(result.kind, 'parcel')
  return result as ParcelUpdate
}
const kind = (...args: Parameters<typeof mail>) => extract(mail(...args), ME).kind

test('Cainiao', () => {
  const from = 'france-noreply@eu-service.cainiao.com'
  const arrived = parcel(from, 'Colis plateforme e-commerce DOFR0000000000001HD – Je suis arrivé à la station')
  assert.deepEqual([arrived.trackingNumber, arrived.carrier, arrived.status], ['DOFR0000000000001HD', 'cainiao', 'in_transit'])
  assert.equal(parcel(from, 'Colis DOFR0000000000001HD – Echec de livraison').status, 'exception')
  assert.equal(parcel(from, 'Colis DOFR0000000000001HD – Livraison réussie').status, 'delivered')
  const address = parcel('x@service.cainiao.com', "Confirmation de l'adresse de votre colis",
    'Votre colis (numéro de suivi : DOFR0000000000001HD) veuillez fournir les informations dans un délai de 48 heures :')
  assert.deepEqual(address.action, { type: 'address', deadline: '2026-12-18' })
  assert.equal(kind('livraison@service.cainiao.com', 'Re:Commande DOFR0000000000001HD'), 'ignored')
})

test('AliExpress links an order to its tracking number', () => {
  const from = 'transaction@notice.aliexpress.com'
  const order = parcel(from, 'Commande 1000000000000001 : reçue par le centre de tri', 'Détails du colis . Figurine... 18cm x1')
  assert.deepEqual([order.orderNumber, order.trackingNumber, order.label], ['1000000000000001', undefined, 'Figurine'])
  const shipped = parcel(from, 'Colis DOFR0000000000001HD : a quitté la région de départ', '', [
    'https://www.aliexpress.com/p?tradeOrderId=1000000000000001',
  ])
  assert.deepEqual([shipped.orderNumber, shipped.trackingNumber], ['1000000000000001', 'DOFR0000000000001HD'])
})

test('Chronopost', () => {
  const from = 'avisage-ne-pas-repondre@chronopost.fr'
  const shipped = parcel(from, 'Votre colis ACME est en chemin AB000000001FR', 'Votre colis AB000000001FR expédié par ACME est en chemin.')
  assert.deepEqual([shipped.status, shipped.merchant], ['in_transit', 'ACME'])
  assert.equal(parcel(from, 'Votre colis est en cours de livraison AB000000001FR').status, 'out_for_delivery')
  assert.equal(parcel('ne-pas-repondre@chronopost.fr', 'Preuve de dépôt de votre colis', 'votre colis n° AB000000002TS le').direction, 'outgoing')
  assert.equal(kind('enquetesatisfaction-shop2shop@chronopost.fr', 'Suite à votre dépôt', 'AB000000002TS'), 'ignored')
})

test('Pickup shop and locker', () => {
  const from = 'chronopost@network2.pickup.fr'
  const shop = parcel(from, 'Votre colis est arrivé en relais Pickup',
    "Récupérez votre colis jusqu'au 24 décembre 2026 inclus. présentez ce Pickup Pass au relais EPICERIE TEST. communiquez le code de retrait suivant au commerçant : 123456 Détails du colis Numéro de colis AB000000001TS Expéditeur ACME Statut")
  assert.equal(shop.status, 'available_for_pickup')
  assert.equal(shop.merchant, 'ACME')
  assert.deepEqual(shop.action, { type: 'pickup', deadline: '2026-12-24', place: 'EPICERIE TEST', code: '123456' })
  const locker = parcel(from, 'Important : Changement de votre point Pickup',
    "jusqu'au 1er janvier 2027 inclus Identifiant : 1111 Code d'ouverture : 2222 devant le lecteur de la Consigne Test. Numéro de colis AB000000001FR Expéditeur ACME Statut")
  assert.deepEqual(locker.action, { type: 'pickup', deadline: '2027-01-01', place: 'Consigne Test', code: '1111 / 2222' })
  assert.equal(parcel(from, 'Votre colis a été retiré', 'Numéro de colis AB000000001TS Expéditeur ACME Statut').status, 'delivered')
})

test('Mondial Relay', () => {
  const from = 'noreply@mondialrelay.fr'
  const ready = parcel(from, 'Votre colis 00000001 est disponible',
    "Votre colis Leboncoin n°00000001 est disponible ! CODE DE RETRAIT 123456 LOCKER LOCKER TEST RETRAIT JUSQU'AU 02/01 Un imprévu ?")
  assert.deepEqual([ready.trackingNumber, ready.merchant], ['00000001', 'Leboncoin'])
  // The deadline falls in the year after the mail.
  assert.deepEqual(ready.action, { type: 'pickup', code: '123456', place: 'LOCKER TEST', deadline: '2027-01-02' })
  assert.equal(parcel(from, 'Bonne nouvelle : votre colis prend la route', 'Votre colis n°00000001 a été').direction, 'incoming')
  assert.equal(parcel(from, 'Votre colis est entre de bonnes mains', 'Votre colis n°00000002 déposé').direction, 'outgoing')
  assert.equal(kind(from, 'Une personne souhaite vous envoyer un colis !'), 'ignored')
})

test('DHL', () => {
  const odd = (text: string) => parcel('noreply.odd@dhl.com', 'DHL On Demand Delivery', text)
  const duty = parcel('dutycash@dhl.com', 'Alerte concernant le paiement des droits de douane/taxes',
    'Votre envoi DHL Express avec le bordereau N° 0000000001 de ACME CO., LTD. va arriver. Le montant estimé est de EUR 12.34.')
  assert.deepEqual([duty.trackingNumber, duty.merchant, duty.status], ['0000000001', 'ACME CO., LTD', 'customs'])
  assert.deepEqual(duty.action, { type: 'customs', amount: 'EUR 12.34' })
  const paid = parcel('dutycash@dhl.com', 'DHL Express Reçu du paiement', "l'envoi DHL Express avec le bordereau N° 0000000001 de ACME a été réalisé")
  assert.deepEqual([paid.resolves, paid.status], ['customs', undefined])
  const ready = odd('Envoi Disponible Pour Retrait bordereau N° 0000000001 de ACME est à votre disposition dans les sept jours calendaires qui suivent. DÉTAILS DU POINT DE RETRAIT LOCKER Bordereau N°. 0000000001 Point de retrait / locker U TEST (Relais A1) 1 rue')
  assert.deepEqual(ready.action, { type: 'pickup', deadline: '2026-12-23', place: 'U TEST (Relais A1)' })
  const missed = odd("Désolés, Nous N'avons Pas Pu Vous Livrer! livrer votre envoi DHL Express 0000000001 de ACME aujourd'hui car vous étiez absent")
  assert.deepEqual([missed.status, missed.merchant], ['exception', 'ACME'])
  assert.equal(odd("VOTRE LIVRAISON EST PREVUE POUR AUJOURD'HUI bordereau N° 0000000001 de ACME est").status, 'out_for_delivery')
  assert.equal(odd("VOTRE ENVOI EST EN COURS D'ACHEMINEMENT bordereau N° 0000000001 de ACME est").status, 'in_transit')
})

test('shops', () => {
  const shipped = parcel('confirmation-commande@amazon.fr', 'Expédié : "Lampe de test..."', 'Commandé Expédié Livré N° de commande 000-0000000-0000001')
  assert.deepEqual([shipped.status, shipped.orderNumber, shipped.label], ['in_transit', '000-0000000-0000001', 'Lampe de test'])
  assert.equal(parcel('no-reply.cdiscount@servicenotification.net', 'Votre colis est en route !', 'suivi 6A00000000001').carrier, 'colissimo')
  assert.equal(kind('contact@mail.joybuy.com', 'Joybuy', 'Votre colis Joybuy est en cours de livraison !'), 'unrecognized')
})

test('unknown senders, lookalike domains and my own mails', () => {
  assert.equal(kind('a@example.org', 'Colis AB000000001FR'), 'unrecognized')
  assert.equal(kind('a@fakedhl.com', 'DHL', 'bordereau N° 0000000001 de ACME est'), 'unrecognized')
  assert.equal(kind('a@dhl.com.evil.test', 'DHL', 'bordereau N° 0000000001 de ACME est'), 'unrecognized')
  assert.equal(kind(ME, 'Colis DOFR0000000000001HD'), 'ignored')
})
