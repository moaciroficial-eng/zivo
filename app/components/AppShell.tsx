'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Wordmark } from '@/app/components/Wordmark'
import { LogoMark } from '@/app/components/LogoMark'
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

  // Telas "cheias" (ocupam a altura toda, têm navegação própria) escondem a
  // barra de abas pra não cobrir o rodapé/composer.
  const telaCheia = pathname.startsWith('/whatsapp') || pathname.startsWith('/caixa')

  return (
    <div className="relative min-h-screen bg-[#0B0B0D] text-[#F4EFE7] overflow-x-hidden">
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
        <div className="lg:hidden sticky top-0 z-20 flex items-center gap-3 px-4 py-3 bg-[#0B0B0D]/95 border-b border-[#C79A54]/10 backdrop-blur-md">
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
            <LogoMark size={28} />
            <Wordmark className="text-[#F4EFE7] text-lg" />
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
