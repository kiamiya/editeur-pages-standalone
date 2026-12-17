// Texte riche (B09) : gras, italique, liens, listes, alignement ; tailles et couleurs limitées à la charte.
// Le collage depuis Word ou Google Docs est nettoyé par le schéma de l'éditeur (seules les mises en forme prévues sont gardées).
import { useEffect } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style'
import TextAlign from '@tiptap/extension-text-align'
import { useApp } from '../state'

export function RichText({ html, onChange }: { html: string; onChange(html: string): void }) {
  const { config } = useApp()
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3, 4] }, link: { openOnClick: false, protocols: ['mailto', 'tel'] }, code: false, codeBlock: false }),
      TextStyle,
      FontSize,
      Color,
      TextAlign.configure({ types: ['heading', 'paragraph'] })
    ],
    content: html,
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
    editorProps: {
      attributes: { class: 'rt-content', 'aria-label': 'Texte' },
      // Collage : on retire classes et styles hérités de Word / Google Docs.
      transformPastedHTML: (h) =>
        h
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/\s(class|style|lang|id|dir)="[^"]*"/gi, '')
          .replace(/<\/?(o:p|span|font)[^>]*>/gi, '')
    }
  })

  useEffect(() => {
    if (editor && html !== editor.getHTML() && !editor.isFocused) editor.commands.setContent(html, { emitUpdate: false })
  }, [html, editor])

  if (!editor) return null
  const btn = (label: string, active: boolean, run: () => void, title: string) => (
    <button type="button" className={`tb ${active ? 'on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={run} title={title} aria-pressed={active}>
      {label}
    </button>
  )
  const chain = () => editor.chain().focus()
  return (
    <div className="rt">
      <div className="toolbar" role="toolbar" aria-label="Mise en forme">
        {btn('G', editor.isActive('bold'), () => chain().toggleBold().run(), 'Gras (Ctrl+B)')}
        {btn('I', editor.isActive('italic'), () => chain().toggleItalic().run(), 'Italique (Ctrl+I)')}
        {btn('S', editor.isActive('underline'), () => chain().toggleUnderline().run(), 'Souligné')}
        <span className="sep" />
        {btn('• Liste', editor.isActive('bulletList'), () => chain().toggleBulletList().run(), 'Liste à puces')}
        {btn('1. Liste', editor.isActive('orderedList'), () => chain().toggleOrderedList().run(), 'Liste numérotée')}
        {btn('« »', editor.isActive('blockquote'), () => chain().toggleBlockquote().run(), 'Citation')}
        <span className="sep" />
        {btn('⟸', editor.isActive({ textAlign: 'left' }), () => chain().setTextAlign('left').run(), 'Aligner à gauche')}
        {btn('⟺', editor.isActive({ textAlign: 'center' }), () => chain().setTextAlign('center').run(), 'Centrer')}
        {btn('⟹', editor.isActive({ textAlign: 'right' }), () => chain().setTextAlign('right').run(), 'Aligner à droite')}
        <span className="sep" />
        {btn('Lien', editor.isActive('link'), () => {
          const prev = editor.getAttributes('link').href as string | undefined
          const url = prompt('Adresse du lien (laisser vide pour retirer)', prev ?? 'https://')
          if (url === null) return
          if (!url) chain().unsetLink().run()
          else chain().extendMarkRange('link').setLink({ href: url }).run()
        }, 'Lien')}
        <select
          aria-label="Taille du texte"
          value={(editor.getAttributes('textStyle').fontSize as string) ?? ''}
          onChange={(e) => (e.target.value ? chain().setFontSize(e.target.value).run() : chain().unsetFontSize().run())}
        >
          <option value="">Taille</option>
          {config.theme.fontSizes.map((f) => (
            <option key={f.value} value={f.value}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Couleur du texte"
          value={(editor.getAttributes('textStyle').color as string) ?? ''}
          onChange={(e) => (e.target.value ? chain().setColor(e.target.value).run() : chain().unsetColor().run())}
        >
          <option value="">Couleur</option>
          {config.theme.colors.map((c) => (
            <option key={c.value} value={c.value}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <EditorContent editor={editor} />
    </div>
  )
}
