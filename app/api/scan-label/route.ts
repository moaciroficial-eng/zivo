import Anthropic from '@anthropic-ai/sdk'
import { createServerClient } from '@supabase/ssr'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { getTenantContext } from '@/lib/tenant'

const anthropic = new Anthropic()

const SUPPORTED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
type SupportedType = typeof SUPPORTED_TYPES[number]

export async function POST(request: NextRequest) {
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: () => {},
      },
    },
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new NextResponse('Unauthorized', { status: 401 })
  const tenantId = (await getTenantContext())?.tenantId ?? user.id

  const { image, mediaType } = await request.json()

  if (!image) return NextResponse.json({ error: 'Imagem não fornecida' }, { status: 400 })

  const normalizedType: SupportedType =
    (SUPPORTED_TYPES as readonly string[]).includes(mediaType) ? mediaType : 'image/jpeg'

  let aiText: string
  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 512,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: normalizedType, data: image },
            },
            {
              type: 'text',
              text: `Analise esta imagem de etiqueta de produto de uma loja de roupas masculinas. Extraia as informações e retorne SOMENTE um JSON válido, sem markdown, sem explicação extra.

Formato exato:
{"nome":"...","marca":null,"categoria":"camiseta","tamanho":null,"preco_venda":null,"preco_custo":null,"codigo_produto":null,"cor":null}

Regras gerais:
- "categoria" deve ser exatamente: "camiseta", "blusa", "camisa", "polo", "regata", "calca", "bermuda", "tenis", "chinelo" ou "outros"
  - Use "polo" para camisetas polo (com gola e botões)
  - Use "blusa" para blusas femininas
  - Use "camisa" para camisas sociais, camisas masculinas com botões (ex: "CAMISA MC", "CAMISA SOCIAL", "CAMISA XADREZ")
  - Use "camiseta" para camisetas básicas, t-shirts sem botões
  - Use "bermuda" para bermudas e shorts
  - Use "calca" apenas para calças longas (jeans, sarja, jogger, moletom)
- "tamanho": string com o tamanho identificado (ex: "M", "G", "42") ou null
- "preco_venda" e "preco_custo": número (ex: 89.90) ou null — sem R$
- Preencha preços SOMENTE se o valor estiver explicitamente impresso na etiqueta; se não encontrar, use null — nunca estime nem infira preços
- "nome" em português, capitalizado (ex: "Camiseta Básica", "Calça Jeans Slim")
- "cor": cor principal do produto exatamente como escrita na etiqueta, sem traduzir (ex: se a etiqueta diz "Black", retorne "Black"; se diz "Preto", retorne "Preto") ou null se não identificada; se o valor for um código interno opaco (ex: "THBDS", "007", "000007", sequências alfanuméricas sem significado de cor), use null
- Se não encontrar algo, use null

Regras para "codigo_produto" (código de referência / SKU):
- Procure por prefixos como "REF:", "REF.:", "REF ", "Ref.", "COD:", "COD.", "SKU:", "Art.", "ART.", "Cód.", "Código:"
- Também pode aparecer como código alfanumérico isolado próximo ao topo ou ao código de barras (ex: "ABC-1234", "12345-01", "TN-042-P")
- Ignore sequências numéricas longas (8+ dígitos) que são código de barras EAN/UPC
- Retorne apenas o valor, sem o prefixo — ex: "123456" e não "REF: 123456"
- Se houver ambiguidade entre dois possíveis códigos, prefira o mais curto e alfanumérico`,
            },
          ],
        },
      ],
    })
    aiText = response.content[0].type === 'text' ? response.content[0].text.trim() : ''
  } catch (err) {
    console.error('Anthropic scan-label error:', err)
    return NextResponse.json({ error: 'Erro ao processar a imagem. Tente novamente.' }, { status: 500 })
  }

  const jsonMatch = aiText.match(/\{[\s\S]*\}/)
  if (!jsonMatch) {
    return NextResponse.json({ error: 'Não foi possível extrair dados da imagem. Tente uma foto mais nítida.' }, { status: 422 })
  }

  try {
    const data = JSON.parse(jsonMatch[0])

    if (data.marca && data.preco_venda != null && data.preco_custo == null) {
      const { data: marca } = await supabase
        .from('marcas')
        .select('markup')
        .eq('user_id', tenantId)
        .ilike('nome', data.marca)
        .maybeSingle()

      if (marca && marca.markup > 0) {
        data.preco_custo = parseFloat((data.preco_venda / marca.markup).toFixed(2))
      }
    }

    return NextResponse.json(data)
  } catch {
    return NextResponse.json({ error: 'Resposta inválida da IA. Tente novamente.' }, { status: 422 })
  }
}
