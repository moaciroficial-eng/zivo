'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { destinoAposLogin, planoValido } from '@/lib/onboarding'

export type LoginState = { error: string } | undefined
export type ActionState = { error?: string; success?: string } | undefined

export async function login(_state: LoginState, formData: FormData): Promise<LoginState> {
  const supabase = await createClient()

  const { data, error } = await supabase.auth.signInWithPassword({
    email: formData.get('email') as string,
    password: formData.get('password') as string,
  })

  if (error) {
    return { error: 'Email ou senha inválidos.' }
  }

  /* Lojista novo que parou no meio da entrada guiada volta pra onde
     parou. Loja antiga sem progresso (Moca.us) e qualquer erro de
     leitura vão direto pro painel — nunca prender quem já usa. */
  let destino: '/onboarding' | '/dashboard' = '/dashboard'
  if (data.user) {
    const { data: progresso, error: erroProgresso } = await supabase
      .from('onboarding_progresso')
      .select('concluido_em')
      .eq('user_id', data.user.id)
      .maybeSingle()
    if (!erroProgresso) destino = destinoAposLogin(progresso)
  }

  redirect(destino)
}

export async function logout() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/')
}

export async function signup(_state: ActionState, formData: FormData): Promise<ActionState> {
  const supabase = await createClient()

  const email = (formData.get('email') as string | null)?.trim() ?? ''
  const password = (formData.get('password') as string | null) ?? ''
  const nomeLoja = (formData.get('nome_loja') as string | null)?.trim() ?? ''
  const nomeDono = (formData.get('nome_dono') as string | null)?.trim() ?? ''
  const whatsappDono = ((formData.get('whatsapp_dono') as string | null) ?? '').replace(/\D/g, '')
  const planoBruto = formData.get('plano')
  const plano = planoValido(planoBruto) ? planoBruto : 'essencial'

  if (!email || !password || !nomeLoja) {
    return { error: 'Preencha nome da loja, e-mail e senha.' }
  }

  if (password.length < 6) {
    return { error: 'A senha deve ter pelo menos 6 caracteres.' }
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        nome_loja: nomeLoja,
        nome_dono: nomeDono || null,
        plano_escolhido: plano,
      },
    },
  })

  if (error) {
    if (error.message.includes('already registered')) {
      return { error: 'Este e-mail já está cadastrado. Entre com ele ou recupere a senha.' }
    }
    return { error: 'Erro ao criar conta. Confira os dados e tente novamente.' }
  }

  /* E-mail já cadastrado com confirmação ligada volta "disfarçado"
     (usuário sem identidade). Não fingir que criou conta nova. */
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return { error: 'Este e-mail já está cadastrado. Entre com ele ou recupere a senha.' }
  }

  /* Sem sessão = confirmação de e-mail ligada. Não mandar pra tela
     logada (a pessoa cairia de volta na página inicial sem entender):
     avisar pra confirmar e entrar — a entrada guiada espera ela. */
  if (!data.session || !data.user) {
    return {
      success:
        'Conta criada! Enviamos um e-mail de confirmação — abra ele, confirme e depois entre aqui. Sua entrada guiada começa logo após o login.',
    }
  }

  const userId = data.user.id
  await supabase.from('loja_config').upsert(
    {
      user_id: userId,
      nome_loja: nomeLoja,
      owner_phone: whatsappDono || null,
    },
    { onConflict: 'user_id' },
  )
  /* Teste grátis com o plano escolhido (status nasce 'trial' no banco).
     Se falhar, a entrada guiada salva o plano no passo 1. */
  await supabase
    .from('assinaturas')
    .upsert({ user_id: userId, plano }, { onConflict: 'user_id' })
  /* Progresso da entrada guiada (tolerante enquanto a migration
     20261216000006 não entra: sem a tabela, a tela salva no aparelho). */
  await supabase.from('onboarding_progresso').upsert(
    {
      user_id: userId,
      passo_atual: 'plano',
      plano_escolhido: plano,
      passos_concluidos: [],
      passos_pulados: [],
      dados: { nomeLoja },
    },
    { onConflict: 'user_id' },
  )

  redirect('/onboarding')
}

export async function resetPassword(_state: ActionState, formData: FormData): Promise<ActionState> {
  const supabase = await createClient()
  const email = formData.get('email') as string

  if (!email) return { error: 'Informe seu e-mail.' }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://zivo-navy.vercel.app'

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${appUrl}/reset-password`,
  })

  if (error) return { error: 'Erro ao enviar o e-mail. Verifique o endereço.' }

  return { success: 'E-mail enviado! Verifique sua caixa de entrada.' }
}
