'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Wordmark } from '@/app/components/Wordmark'
import Sidebar from './Sidebar'
import MobileTabBar from './MobileTabBar'

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    setSidebarOpen(false)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname])

  // Landing e páginas PÚBLICAS do clube (/clube/<slug>) não usam o chrome do app
  if (pathname === '/' || /^\/clube\/[^/]+/.test(pathname)) return <>{children}</>

  /* Entrada do lojista (cadastro, login e entrada guiada) é tela cheia,
     sem menu do painel: quem está chegando vê um passo por vez. */
  if (['/login', '/signup', '/onboarding'].includes(pathname)) return <>{children}</>

  // Telas "cheias" (ocupam a altura toda, têm navegação própria) escondem a
  // barra de abas pra não cobrir o rodapé/composer.
  const telaCheia = pathname.startsWith('/whatsapp') || pathname.startsWith('/caixa')

  return (
    <div className="relative min-h-screen bg-[#09090b] text-white overflow-x-hidden">
      {/* Mobile overlay */}
      <div
        className={`fixed inset-0 bg-black/60 z-40 backdrop-blur-sm lg:hidden transition-opacity duration-300 ${
          sidebarOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={() => setSidebarOpen(false)}
      />

      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Main content — no margin on mobile (sidebar is off-screen), ml-60 on desktop */}
      <div className="lg:ml-60 flex flex-col min-h-screen">
        {/* Mobile top bar */}
        <div className="lg:hidden sticky top-0 z-20 flex items-center gap-3 px-4 py-3 bg-zinc-950/95 border-b border-zinc-800/60 backdrop-blur-md">
          <button
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menu"
            className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
          <Link href="/dashboard" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#141317] flex items-center justify-center shadow-md shadow-black/30">
              <svg width="16" height="16" viewBox="0 0 32 32" fill="none">
                <path d="M16 9 L16 23" stroke="#C79A54" strokeWidth="2.7" strokeLinecap="round" />
                <path d="M10.5 13 L21.5 13" stroke="#C79A54" strokeWidth="2.7" strokeLinecap="round" />
              </svg>
            </div>
            <Wordmark className="text-white text-lg" />
          </Link>
        </div>

        {/* Page content */}
        <div className={`flex-1 flex flex-col ${telaCheia ? '' : 'pb-[calc(3.75rem+env(safe-area-inset-bottom))] lg:pb-0'}`}>
          {children}
        </div>
      </div>

      {/* Barra de abas (celular) — cara de app */}
      {!telaCheia && <MobileTabBar onMore={() => setSidebarOpen(true)} />}
    </div>
  )
}
