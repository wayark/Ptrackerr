import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractUrls, findCandidates, guessType, isValidUpu, mask } from './extract.ts'

const values = (text: string, urls: string[] = []) => findCandidates(text, urls).map((c) => c.value)

test('UPU check digit', () => {
  assert.equal(isValidUpu('RR473124829GB'), true)
  assert.equal(isValidUpu('RR473124828GB'), false)
})

test('finds known formats in text', () => {
  assert.deepEqual(values('Colis 6A00000000000 et RR473124829GB'), ['6A00000000000', 'RR473124829GB'].sort().reverse())
  assert.deepEqual(values('LP00000000000000'), ['LP00000000000000'])
  assert.deepEqual(values('DOXX0000000000000XX'), ['DOXX0000000000000XX'])
  assert.deepEqual(values('Commande 123-1234567-1234567'), ['123-1234567-1234567'])
})

test('finds a number hidden in an encoded link', () => {
  const urls = extractUrls('<a href="https://example.com/r?x=1&amp;u=https%3A%2F%2Fa.fr%2F%3Fcode%3D6A00000000000">Suivre</a>')
  assert.deepEqual(findCandidates('', urls), [{ kind: 'colissimo', value: '6A00000000000', source: 'url' }])
})

test('reads known link parameters', () => {
  assert.deepEqual(findCandidates('', ['https://www.dhl.com/x?a=1&tracking-id=0000000000&b=2']), [
    { kind: 'url-param', value: '0000000000', source: 'url' },
  ])
  assert.deepEqual(values('', ['https://a.fr/?tracking-id=newsletter']), [])
})

test('falls back to keywords but ignores plain words', () => {
  assert.deepEqual(values('Numéro de suivi : 12345678901234'), ['12345678901234'])
  assert.deepEqual(values('Suivi colis disponible maintenant'), [])
})

test('guesses the mail type, subject first', () => {
  assert.equal(guessType('Votre colis est disponible en relais', 'colis expédié'), 'retrait')
  assert.equal(guessType('Donnez votre avis', 'votre colis a été livré'), 'enquête')
  assert.equal(guessType('Bonjour', ''), 'inconnu')
})

test('masks values', () => assert.equal(mask('6A00000000099'), '6A*********99'))
