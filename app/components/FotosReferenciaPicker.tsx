'use client'

import {
  PAPEIS_REFERENCIA,
  type FotoReferencia,
  type PapelReferencia,
  type ReferenciaPendente,
} from '@/lib/fotos-referencia'

/* Seletor das até 2 fotos de referência (detalhes + tecido) que
   acompanham a foto principal pra Muse montar a imagem final.
   Cada papel tem um espaço: ou a foto já salva, ou a escolhida na
   tela aguardando envio. Não são fotos de catálogo. */
export default function FotosReferenciaPicker({
  pendentes,
  salvas = [],
  onChange,
  onRemoverSalva,
  disabled = false,
}: {
  pendentes: ReferenciaPendente[]
  salvas?: FotoReferencia[]
  onChange: (pendentes: ReferenciaPendente[]) => void
  onRemoverSalva?: (papel: PapelReferencia) => void
  disabled?: boolean
}) {
  function escolher(papel: PapelReferencia, file: File) {
    const anterior = pendentes.find(p => p.papel === papel)
    if (anterior) URL.revokeObjectURL(anterior.preview)
    onChange([
      ...pendentes.filter(p => p.papel !== papel),
      { papel, file, preview: URL.createObjectURL(file) },
    ])
  }

  function removerPendente(papel: PapelReferencia) {
    const anterior = pendentes.find(p => p.papel === papel)
    if (anterior) URL.revokeObjectURL(anterior.preview)
    onChange(pendentes.filter(p => p.papel !== papel))
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <p className="text-sm font-medium text-zinc-300">
          Fotos de referência <span className="text-zinc-500 font-normal">(opcional, até 2)</span>
        </p>
        <p className="text-xs text-zinc-500 mt-0.5">
          Junto com a foto principal, ajudam a Muse a montar a foto final mais real.
          Não viram foto do catálogo.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {PAPEIS_REFERENCIA.map(({ papel, label, ajuda }) => {
          const pendente = pendentes.find(p => p.papel === papel)
          const salva = !pendente ? salvas.find(s => s.papel === papel) : undefined
          const preview = pendente?.preview ?? salva?.url
          return (
            <div key={papel} className="relative">
              {preview ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={preview}
                    alt={label}
                    className="w-full h-28 object-cover rounded-2xl bg-zinc-800 border border-zinc-700"
                  />
                  <span className="absolute bottom-2 left-2 bg-black/70 text-white text-[11px] font-medium px-2 py-1 rounded-lg backdrop-blur-sm">
                    {label}
                  </span>
                  {(pendente || onRemoverSalva) && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => (pendente ? removerPendente(papel) : onRemoverSalva?.(papel))}
                      aria-label={`Remover ${label.toLowerCase()}`}
                      className="absolute top-2 right-2 bg-black/70 hover:bg-red-600/90 text-white rounded-full p-1.5 backdrop-blur-sm transition cursor-pointer disabled:opacity-40"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </button>
                  )}
                </>
              ) : (
                <label
                  className={`flex flex-col items-center justify-center gap-1.5 h-28 px-3 text-center bg-zinc-800/50 border-2 border-dashed border-zinc-700 rounded-2xl transition text-zinc-500 ${
                    disabled ? 'opacity-40 pointer-events-none' : 'hover:border-[#C79A54]/50 hover:bg-zinc-800 hover:text-zinc-300 cursor-pointer'
                  }`}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>
                  </svg>
                  <span className="text-xs font-medium text-zinc-300">{label}</span>
                  <span className="text-[11px] leading-tight">{ajuda}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={disabled}
                    onChange={e => {
                      const file = e.target.files?.[0]
                      if (file) escolher(papel, file)
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
