'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { useSwipeDismiss } from '@/components/useSwipeDismiss'
import ConversationList from '@/components/ConversationList'
import ChatWindow, { type StoredMedia } from '@/components/ChatWindow'
import AIPanel from '@/components/AIPanel'
import Settings from '@/components/Settings'
import ContextManager from '@/components/ContextManager'
import KnowledgeBase from '@/components/KnowledgeBase'
import Logs from '@/components/Logs'
import OrderErrorCard from '@/components/OrderErrorCard'
import ReturnCard from '@/components/ReturnCard'

interface Conversation {
  id: number
  customer_phone: string | null
  customer_email: string | null
  customer_name: string | null
  detected_language: string
  unread_count: number
}

const NO_MEDIA: StoredMedia[] = []

export default function Home() {
  const [selectedConvId, setSelectedConvId] = useState<number | null>(null)
  // An order error opens like a chat: its card above the customer's conversation
  const [selectedErrorId, setSelectedErrorId] = useState<number | null>(null)
  // A return opens its customer's conversation (the block is in the chat), or the card alone
  const [selectedReturnId, setSelectedReturnId] = useState<number | null>(null)
  const [returnWithoutConv, setReturnWithoutConv] = useState(false)
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'general' | undefined>(undefined)
  const [showContext, setShowContext] = useState(false)
  const [showKnowledge, setShowKnowledge] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [sendChannel, setSendChannel] = useState<'whatsapp' | 'email'>('whatsapp')
  // Stored attachments (the invoice pdf) from the reply box, for one conversation: both the
  // reply box and the AI panel send them. Kept here because the chat window remounts after sending
  const [attached, setAttached] = useState<{ convId: number; media: StoredMedia[] } | null>(null)
  const attachedMedia = attached && attached.convId === selectedConvId ? attached.media : NO_MEDIA
  const updateAttachedMedia = useCallback((update: (prev: StoredMedia[]) => StoredMedia[]) => {
    if (selectedConvId === null) return
    setAttached(prev => ({ convId: selectedConvId, media: update(prev?.convId === selectedConvId ? prev.media : []) }))
  }, [selectedConvId])

  // An AI answer taken back within its 20 seconds goes back into the AI panel
  const [restoredAnswer, setRestoredAnswer] = useState<{ convId: number; dutch: string; customerLang: string; key: number } | null>(null)

  // Mobile navigation: 'list' or 'chat'
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list')
  const [showMobileAI, setShowMobileAI] = useState(false)

  // After logging in with a recovery code the login page sends you to Security
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('settings') !== 'security') return
    setSettingsTab('general')
    setShowSettings(true)
    params.delete('settings')
    const rest = params.toString()
    window.history.replaceState(null, '', rest ? `/?${rest}` : '/')
  }, [])

  const handleConversationLoad = useCallback((conv: Conversation) => {
    setConversation(conv)
  }, [])

  const handleMessageSent = useCallback(() => {
    setRefreshKey(k => k + 1)
  }, [])

  const handleLanguageChange = useCallback((lang: string) => {
    setConversation(prev => prev ? { ...prev, detected_language: lang } : prev)
  }, [])

  function handleSelect(id: number) {
    setSelectedErrorId(null)
    setSelectedReturnId(null)
    setSelectedConvId(id)
    setConversation(null)
    setMobileView('chat')
  }

  const handleSelectError = useCallback((id: number, conversationId: number | null) => {
    setSelectedReturnId(null)
    setSelectedErrorId(id)
    setSelectedConvId(conversationId)
    setConversation(null)
    setMobileView('chat')
  }, [])

  // A push for an order error opens /?orderError=<id>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const raw = params.get('orderError')
    if (!raw) return
    params.delete('orderError')
    const rest = params.toString()
    window.history.replaceState(null, '', rest ? `/?${rest}` : '/')
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) return
    fetch(`/api/order-errors/${id}`)
      .then(r => (r.ok ? r.json() : null))
      .then((item: { id: number; conversation_id: number | null } | null) => { if (item) handleSelectError(item.id, item.conversation_id) })
      .catch(() => {})
  }, [handleSelectError])

  const handleSelectReturn = useCallback((id: number, conversationId: number | null) => {
    setSelectedErrorId(null)
    setSelectedReturnId(id)
    setReturnWithoutConv(conversationId === null)
    setSelectedConvId(conversationId)
    setConversation(null)
    setMobileView('chat')
  }, [])

  // A push for a return opens /?return=<id>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const raw = params.get('return')
    if (!raw) return
    params.delete('return')
    const rest = params.toString()
    window.history.replaceState(null, '', rest ? `/?${rest}` : '/')
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) return
    fetch(`/api/returns/${id}`)
      .then(r => (r.ok ? r.json() : null))
      .then((item: { id: number; conversation_id: number | null } | null) => { if (item) handleSelectReturn(item.id, item.conversation_id) })
      .catch(() => {})
  }, [handleSelectReturn])

  // Undo for archiving: a toast for a few seconds after a conversation is archived
  const [archivedId, setArchivedId] = useState<number | null>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showArchiveUndo = useCallback((id: number) => {
    setArchivedId(id)
    if (undoTimer.current) clearTimeout(undoTimer.current)
    undoTimer.current = setTimeout(() => setArchivedId(null), 6000)
  }, [])
  async function undoArchive() {
    if (archivedId === null) return
    await fetch(`/api/conversations/${archivedId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_archived: false }),
    })
    setArchivedId(null)
    handleMessageSent()
  }

  const aiSheetRef = useSwipeDismiss(() => setShowMobileAI(false), showMobileAI)

  function handleBack() {
    setMobileView('list')
    setShowMobileAI(false)
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-surface-0">

      {/* Conversation list — full screen on mobile when mobileView==='list', fixed width on desktop */}
      <div className={`${mobileView === 'list' ? 'flex' : 'hidden'} md:flex flex-col h-full w-full md:w-auto overflow-hidden`}>
        <ConversationList
          selectedId={selectedConvId}
          onSelect={handleSelect}
          selectedErrorId={selectedErrorId}
          onSelectError={handleSelectError}
          selectedReturnId={selectedReturnId}
          onSelectReturn={handleSelectReturn}
          onOpenSettings={() => setShowSettings(true)}
          onOpenContext={() => setShowContext(true)}
          onOpenKnowledge={() => setShowKnowledge(true)}
        />
      </div>

      {/* Chat window — full screen on mobile when mobileView==='chat', flex-1 on desktop */}
      <div className={`${mobileView === 'chat' ? 'flex' : 'hidden'} md:flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden`}>
        <ChatWindow
          key={`${selectedErrorId ?? ''}-${selectedReturnId ?? ''}-${selectedConvId}-${refreshKey}`}
          conversationId={selectedConvId}
          header={selectedErrorId
            ? <OrderErrorCard key={selectedErrorId} id={selectedErrorId} onClosed={() => { setSelectedErrorId(null); setSelectedConvId(null); handleBack() }} />
            : selectedReturnId && returnWithoutConv
              ? <ReturnCard key={selectedReturnId} id={selectedReturnId} onClosed={() => { setSelectedReturnId(null); handleBack() }} />
              : undefined}
          onConversationLoad={handleConversationLoad}
          onMessageSent={handleMessageSent}
          attachedMedia={attachedMedia}
          onAttachedMediaChange={updateAttachedMedia}
          onChannelChange={setSendChannel}
          onBack={handleBack}
          onOpenSettings={() => setShowSettings(true)}
          onOpenContext={() => setShowContext(true)}
          onOpenKnowledge={() => setShowKnowledge(true)}
          onArchived={showArchiveUndo}
          onOpenAI={() => setShowMobileAI(true)}
          onRestoreAnswer={answer => {
            if (selectedConvId === null) return
            setRestoredAnswer({ convId: selectedConvId, ...answer, key: Date.now() })
            setShowMobileAI(true)
          }}
        />
      </div>

      {/* AI panel: a column on desktop; on mobile the same instance opens as a bottom
          sheet, so a drafted answer survives closing and reopening the sheet */}
      <div
        className={showMobileAI
          ? 'fixed inset-0 z-50 flex flex-col justify-end bg-black/50 md:static md:z-auto md:bg-transparent md:min-h-0 md:overflow-hidden'
          : 'hidden md:flex md:min-h-0 md:overflow-hidden'}
        onClick={e => { if (showMobileAI && e.target === e.currentTarget) setShowMobileAI(false) }}
      >
        <div ref={aiSheetRef} className={showMobileAI
          ? 'sheet-panel bg-surface-1 rounded-t-2xl max-h-[92dvh] flex flex-col overflow-hidden safe-bottom md:contents'
          : 'contents'}
        >
          {showMobileAI && (
            <div className="md:hidden flex justify-center pt-2 pb-1 shrink-0">
              <div className="w-10 h-1 bg-border rounded-full" />
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col md:contents">
            <AIPanel
              conversation={conversation}
              attachedMedia={attachedMedia}
              onMessageSent={() => {
                // The attachments went along with the AI answer
                setAttached(prev => (prev && prev.convId === selectedConvId ? null : prev))
                handleMessageSent()
                setShowMobileAI(false)
              }}
              onClose={() => setShowMobileAI(false)}
              sendChannel={sendChannel}
              onLanguageChange={handleLanguageChange}
              restore={restoredAnswer}
            />
          </div>
        </div>
      </div>

      {/* Modals */}
      {showSettings && (
        <Settings
          initialTab={settingsTab}
          onClose={() => { setShowSettings(false); setSettingsTab(undefined) }}
          onOpenLogs={() => { setShowSettings(false); setShowLogs(true) }}
        />
      )}
      {showContext && <ContextManager onClose={() => setShowContext(false)} />}
      {showKnowledge && <KnowledgeBase onClose={() => setShowKnowledge(false)} />}
      {showLogs && <Logs onClose={() => setShowLogs(false)} />}

      {archivedId !== null && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-[70] flex items-center gap-4 bg-text-primary text-white text-sm pl-4 pr-2 py-2 rounded-xl shadow-lg fade-in">
          <span>Gesprek gearchiveerd</span>
          <button onClick={undoArchive} className="font-semibold text-white underline underline-offset-2 px-2 py-1.5">
            Ongedaan maken
          </button>
        </div>
      )}
    </div>
  )
}
