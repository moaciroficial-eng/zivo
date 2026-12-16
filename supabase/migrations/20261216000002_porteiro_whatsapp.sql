-- Porteiro do WhatsApp: responde saudação pura ("oi", "bom dia") por
-- regra, sem IA paga, quando ninguém respondeu — pra conversa não
-- ficar no vácuo e a janela de 24h da Meta não fechar.
--
-- NÃO APLICAR sem o sim do dono. O código funciona antes dela:
-- sem as colunas, o porteiro não age e a tela de configurações
-- mostra "aguardando ativação".
--
-- Nasce DESLIGADO em toda loja (default false): cada lojista liga
-- nas Configurações da Loja quando quiser. A mensagem enviada é
-- registrada em whatsapp_mensagens com raw.origem='porteiro'
-- (auditoria; aparece com selo "🚪 porteiro" na conversa).

alter table public.loja_config
  add column if not exists porteiro_ativo boolean not null default false,
  add column if not exists porteiro_mensagem text;

comment on column public.loja_config.porteiro_ativo is
  'Porteiro do WhatsApp ligado? Responde só saudação pura por regra, sem IA.';
comment on column public.loja_config.porteiro_mensagem is
  'Mensagem personalizada do porteiro (opcional; {nome} = nome do cliente). Vazio = padrão por período do dia.';
