import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PASSOS_ONBOARDING,
  PLANOS_ENTRADA,
  PROGRESSO_INICIAL,
  TRIAL_DIAS,
  checklistFinal,
  concluirPasso,
  destinoAposLogin,
  diasRestantesTrial,
  estadoWhatsapp,
  normalizarProgresso,
  percentualProgresso,
  podeGravarPlano,
  progressoParaLinha,
  pularPasso,
  telefoneBrValido,
  tudoPronto,
  validarLoja,
  validarPix,
} from '../lib/onboarding.ts'

test('planos de entrada são Essencial R$149 e Pro R$249 com trial', () => {
  assert.equal(PLANOS_ENTRADA.essencial.preco, 149)
  assert.equal(PLANOS_ENTRADA.pro.preco, 249)
  assert.equal(TRIAL_DIAS, 14)
})

test('passos são um por vez, na ordem combinada', () => {
  assert.deepEqual([...PASSOS_ONBOARDING], ['plano', 'loja', 'produtos', 'whatsapp', 'pix', 'pronto'])
})

test('concluir avança e pular continua pendência (não vira pronto)', () => {
  let p = concluirPasso(PROGRESSO_INICIAL, 'plano')
  assert.equal(p.passoAtual, 'loja')
  p = pularPasso(p, 'loja')
  assert.equal(p.passoAtual, 'produtos')
  assert.deepEqual(p.passosPulados, ['loja'])
  assert.equal(percentualProgresso(p), 17)
  // voltar e concluir tira de pulado
  p = concluirPasso(p, 'loja')
  assert.deepEqual(p.passosPulados, [])
})

test('progresso normaliza lixo do banco sem quebrar', () => {
  const p = normalizarProgresso({
    passo_atual: 'hack',
    plano_escolhido: 'gold',
    passos_concluidos: ['plano', 'plano', 42],
    dados: { cidade: 'Barreiras, BA', segredo: 123 },
    concluido_em: null,
  })
  assert.equal(p.passoAtual, 'plano')
  assert.equal(p.planoEscolhido, null)
  assert.deepEqual(p.passosConcluidos, ['plano'])
  assert.deepEqual(p.dados, { cidade: 'Barreiras, BA' })
  assert.deepEqual(normalizarProgresso(null), PROGRESSO_INICIAL)
})

test('progresso vai e volta da linha do banco (retomável)', () => {
  const p = { ...concluirPasso(PROGRESSO_INICIAL, 'plano'), planoEscolhido: 'pro' as const }
  const volta = normalizarProgresso(progressoParaLinha(p, 'user-1'))
  assert.equal(volta.passoAtual, 'loja')
  assert.equal(volta.planoEscolhido, 'pro')
})

test('login: loja antiga sem progresso vai pro painel, nunca pro onboarding', () => {
  assert.equal(destinoAposLogin(null), '/dashboard')
  assert.equal(destinoAposLogin(undefined), '/dashboard')
  assert.equal(destinoAposLogin({ concluido_em: '2026-12-16T00:00:00Z' }), '/dashboard')
  assert.equal(destinoAposLogin({ concluido_em: null }), '/onboarding')
})

test('onboarding nunca rebaixa quem já paga', () => {
  assert.equal(podeGravarPlano(null), true)
  assert.equal(podeGravarPlano('trial'), true)
  assert.equal(podeGravarPlano('ativa'), false)
  assert.equal(podeGravarPlano('inadimplente'), false)
  assert.equal(podeGravarPlano('cancelada'), false)
})

test('dias restantes do trial', () => {
  const agora = new Date('2026-12-16T12:00:00Z')
  assert.equal(diasRestantesTrial('2026-12-30T12:00:00Z', agora), 14)
  assert.equal(diasRestantesTrial('2026-12-10T12:00:00Z', agora), 0)
  assert.equal(diasRestantesTrial(null, agora), null)
  assert.equal(diasRestantesTrial('lixo', agora), null)
})

test('validação da loja em português simples', () => {
  assert.deepEqual(
    validarLoja({ nomeLoja: 'Moda Center', cidade: 'Barreiras, BA', endereco: '', horario: 'Seg a Sex 9h-18h', whatsappDono: '(77) 99999-0000' }),
    [],
  )
  const erros = validarLoja({ nomeLoja: '', cidade: '', endereco: '', horario: '', whatsappDono: '123' })
  assert.equal(erros.length, 4)
  assert.equal(telefoneBrValido('+55 77 99999-0000'), true)
  assert.equal(telefoneBrValido('99999-0000'), false)
})

test('validação do Pix por tipo de chave', () => {
  assert.deepEqual(validarPix('cnpj', '12.345.678/0001-90', 'Moda Center LTDA'), [])
  assert.ok(validarPix('cnpj', '123', 'Moda Center').length > 0)
  assert.deepEqual(validarPix('email', 'loja@exemplo.com', 'Moda Center'), [])
  assert.ok(validarPix('email', 'nao-e-email', 'Moda Center').length > 0)
  assert.ok(validarPix('aleatoria', 'abc', 'Moda Center').length > 0)
  assert.ok(validarPix('cpf', '123.456.789-00', '').length > 0)
})

test('WhatsApp: só conta conectado com provider, número e token', () => {
  assert.equal(
    estadoWhatsapp({ provider: 'meta', temPhoneNumberId: true, temToken: true, conexaoAutomaticaDisponivel: false }).estado,
    'conectado',
  )
  // provider meta sem token NÃO é conectado (nada de falso verde)
  assert.notEqual(
    estadoWhatsapp({ provider: 'meta', temPhoneNumberId: true, temToken: false, conexaoAutomaticaDisponivel: true }).estado,
    'conectado',
  )
  const indisponivel = estadoWhatsapp({ provider: 'zapi', temPhoneNumberId: false, temToken: false, conexaoAutomaticaDisponivel: false })
  assert.equal(indisponivel.estado, 'indisponivel')
  assert.match(indisponivel.explicacao, /Não é erro seu/)
})

test('checklist final é por fato: pular não marca feito', () => {
  const itens = checklistFinal({
    planoEscolhido: 'essencial',
    nomeLoja: 'Moda Center',
    totalProdutos: 0,
    whatsapp: 'indisponivel',
    pixAtivo: false,
  })
  assert.equal(itens.find((i) => i.id === 'plano')?.estado, 'feito')
  assert.equal(itens.find((i) => i.id === 'produtos')?.estado, 'pendente')
  assert.equal(itens.find((i) => i.id === 'whatsapp')?.estado, 'so_voce')
  assert.equal(itens.find((i) => i.id === 'pix')?.estado, 'so_voce')
  assert.equal(tudoPronto(itens), false)

  const completo = checklistFinal({
    planoEscolhido: 'pro',
    nomeLoja: 'Moda Center',
    totalProdutos: 12,
    whatsapp: 'conectado',
    pixAtivo: true,
  })
  assert.equal(tudoPronto(completo), true)
})
