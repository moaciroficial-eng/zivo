/* ══════════════════════════════════════════════════════════════
   TENANT — núcleo puro (sem banco/rede, testável isolado)

   Decisão arquitetural (diagnóstico Fase 1, seção 3): NÃO renomear
   o `user_id` físico das tabelas (328 filtros, regressão certa).
   O `user_id` continua sendo a chave física do tenant e passa a
   significar "dono da loja" (owner_user_id da organização).
   Membro da equipe resolve, pelo contexto, para o tenant do dono:
   toda query continua filtrando `.eq('user_id', tenantId)`.
   ══════════════════════════════════════════════════════════════ */

export type Role = 'owner' | 'admin' | 'manager' | 'member'

export const ROLES: Role[] = ['owner', 'admin', 'manager', 'member']

export const ROTULO_ROLE: Record<Role, string> = {
  owner: 'Dono',
  admin: 'Administrador',
  manager: 'Gerente',
  member: 'Funcionário',
}

export type Permissao =
  | 'loja.ver'
  | 'vendas.registrar'
  | 'vendas.ver_valores'      // faturamento, custo, relatórios financeiros
  | 'estoque.editar'
  | 'estoque.preco'           // alterar preço de produto já cadastrado
  | 'clientes.editar'
  | 'whatsapp.atender'
  | 'campanhas.disparar'
  | 'configuracoes.editar'
  | 'segredos.editar'         // token Meta, CSC, certificado, MP da loja
  | 'equipe.gerenciar'
  | 'assinatura.gerenciar'

/* Matriz papel → permissões. Espelhada nas tabelas roles/permissions/
   role_permissions da migration (o código é a fonte executável; a
   tabela é o registro consultável/auditável). */
export const PERMISSOES_POR_ROLE: Record<Role, Permissao[]> = {
  owner: [
    'loja.ver', 'vendas.registrar', 'vendas.ver_valores', 'estoque.editar',
    'estoque.preco', 'clientes.editar', 'whatsapp.atender', 'campanhas.disparar',
    'configuracoes.editar', 'segredos.editar', 'equipe.gerenciar', 'assinatura.gerenciar',
  ],
  admin: [
    'loja.ver', 'vendas.registrar', 'vendas.ver_valores', 'estoque.editar',
    'estoque.preco', 'clientes.editar', 'whatsapp.atender', 'campanhas.disparar',
    'configuracoes.editar', 'segredos.editar', 'equipe.gerenciar', 'assinatura.gerenciar',
  ],
  manager: [
    'loja.ver', 'vendas.registrar', 'vendas.ver_valores', 'estoque.editar',
    'estoque.preco', 'clientes.editar', 'whatsapp.atender', 'campanhas.disparar',
  ],
  /* Funcionário: substitui o PIN do modo funcionária — atende e vende,
     sem ver faturamento/custo, sem mexer em preço, configuração ou equipe. */
  member: [
    'loja.ver', 'vendas.registrar', 'clientes.editar', 'whatsapp.atender',
  ],
}

export function pode(role: Role, permissao: Permissao): boolean {
  return PERMISSOES_POR_ROLE[role]?.includes(permissao) ?? false
}

export function ehRole(v: unknown): v is Role {
  return v === 'owner' || v === 'admin' || v === 'manager' || v === 'member'
}

/* Quem pode convidar/alterar/remover quem: owner mexe em todos;
   admin mexe em manager/member (não cria outro admin nem toca no owner). */
export function podeGerenciarMembro(ator: Role, alvoAtual: Role, novoRole?: Role): boolean {
  if (ator === 'owner') return alvoAtual !== 'owner'
  if (ator === 'admin') {
    if (alvoAtual === 'owner' || alvoAtual === 'admin') return false
    if (novoRole === 'owner' || novoRole === 'admin') return false
    return true
  }
  return false
}

export type Membership = {
  organizationId: string
  ownerUserId: string   // = tenantId físico (user_id das tabelas)
  role: Role
  status: string        // ativo | convite | revogado
  organizationStatus?: string | null  // ativa | bloqueada
  isento?: boolean | null             // organização fundadora/isenta de billing
}

export type ContextoResolvido = {
  tenantId: string
  organizationId: string | null
  role: Role
  isento: boolean
  bloqueada: boolean
  /** true quando não há membership (legado 1 login = 1 loja, ou pré-migration) */
  legado: boolean
}

/* Resolve o contexto do tenant a partir das memberships ativas do
   usuário logado. Regras:
   - cookie de organização ativa só vale se for membership ativa dele;
   - sem cookie: prefere a loja da qual ele é owner; senão a primeira;
   - sem membership nenhuma: legado — ele é o dono da própria loja
     (tenantId = próprio id). É o que mantém o login atual do dono
     funcionando antes/depois da migration, sem migração de sessão. */
export function resolverContexto(
  userId: string,
  memberships: Membership[],
  organizacaoPreferida?: string | null,
): ContextoResolvido {
  const ativas = memberships.filter(m => m.status === 'ativo')
  if (ativas.length === 0) {
    return { tenantId: userId, organizationId: null, role: 'owner', isento: false, bloqueada: false, legado: true }
  }
  const escolhida =
    ativas.find(m => organizacaoPreferida && m.organizationId === organizacaoPreferida) ??
    ativas.find(m => m.role === 'owner') ??
    ativas[0]
  return {
    tenantId: escolhida.ownerUserId,
    organizationId: escolhida.organizationId,
    role: escolhida.role,
    isento: escolhida.isento === true,
    bloqueada: escolhida.organizationStatus === 'bloqueada',
    legado: false,
  }
}

/* Erro de "tabela/coluna ainda não existe" (migration da Fase 4 ainda
   não aplicada). O código novo roda ANTES da migration (deploy do PR
   precede a aplicação pelo coordenador) e precisa degradar pro
   comportamento legado em vez de derrubar a loja. */
export function tabelaAusente(erro: unknown): boolean {
  if (!erro || typeof erro !== 'object') return false
  const e = erro as { code?: string; message?: string }
  if (e.code === '42P01' || e.code === '42703' || e.code === 'PGRST205' || e.code === 'PGRST204') return true
  const msg = (e.message ?? '').toLowerCase()
  return msg.includes('does not exist') || msg.includes('could not find the table') || msg.includes('schema cache')
}
