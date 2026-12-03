/**
 * Vector and markup blocks inside chat text.
 *
 * Answers regularly carry a fenced ```svg picture or a small HTML table, and a
 * phone that shows those as raw code is unreadable. Both render inside a
 * JavaScript-disabled WebView with a no-network CSP, the same sandbox mermaid
 * diagrams use: nothing in the answer can run code, load remote assets, or
 * navigate away. react-native-svg is deliberately avoided here — it throws on
 * attributes it does not know, and model-written SVG is full of them.
 */
import { useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { WebView } from 'react-native-webview'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Maximize2, X } from 'lucide-react-native'
import { strings as s } from '../locales/i18n'
import { useTheme, type ThemeColors } from './theme-context'
import { useThemedStyles } from './use-themed-styles'
import { radius, spacing, type } from './theme'

/** A diagram or table taller than this scrolls inside its own box. */
const INLINE_SVG_HEIGHT = 200
const INLINE_HTML_HEIGHT = 240

const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "font-src 'none'",
  "script-src 'none'",
  'media-src data:',
].join('; ')

export function svgBlockHtml(svg: string, background: string): string {
  // Model-written SVG often relies on `viewBox` alone; without a filled viewport
  // `height:auto` collapses the drawing to zero and the block looks blank.
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + `<style>html,body{height:100%;margin:0;background:${background};overflow:auto}`
    + `body{display:flex;align-items:center;justify-content:center;padding:8px;box-sizing:border-box}`
    + `svg{display:block;max-width:100%;max-height:100%;width:auto;height:auto}</style></head>`
    + `<body>${svg.trim()}</body></html>`
}

export function markupBlockHtml(markup: string, background: string, ink: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + `<style>html,body{margin:0;padding:10px;background:${background};color:${ink};`
    + `font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}`
    + `table{border-collapse:collapse;width:100%}td,th{border:1px solid ${ink}33;padding:6px 8px;text-align:left}`
    + `img{max-width:100%;height:auto}h1,h2,h3{margin:8px 0}</style></head><body>${markup}</body></html>`
}

/** Block wrapper shared by both kinds: sandboxed page, expandable to full screen. */
export function RichBlock({ kind, code }: { kind: 'svg' | 'html'; code: string }) {
  const [open, setOpen] = useState(false)
  const { colors } = useTheme()
  const styles = useThemedStyles(createStyles)
  const { height: windowHeight } = useWindowDimensions()
  const html = kind === 'svg' ? svgBlockHtml(code, colors.surface) : markupBlockHtml(code, colors.surface, colors.ink)
  const inlineHeight = kind === 'svg' ? INLINE_SVG_HEIGHT : INLINE_HTML_HEIGHT
  const label = kind === 'svg' ? 'SVG' : 'HTML'
  return <View style={styles.card}>
    <View style={styles.bar}>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={s.chat.toolExpand(label)}
        onPress={() => setOpen(true)} hitSlop={8} style={styles.expand}>
        <Maximize2 size={14} color={colors.muted} />
      </Pressable>
    </View>
    <View style={[styles.webWrap, { height: inlineHeight }]}>
      <Sandbox html={html} background={colors.surface} />
    </View>
    <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
      <SafeAreaView style={[styles.viewer, { backgroundColor: colors.background }]}>
        <View style={[styles.viewerBar, { borderBottomColor: colors.border }]}>
          <Text style={[styles.label, styles.viewerTitle]}>{label}</Text>
          <Pressable onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel={s.diagram.close}
            hitSlop={8} style={styles.viewerButton}>
            <X size={22} color={colors.ink} />
          </Pressable>
        </View>
        <View style={{ flex: 1, maxHeight: windowHeight * 0.82 }}>
          <Sandbox html={html} background={colors.surface} zoom />
        </View>
      </SafeAreaView>
    </Modal>
  </View>
}

function Sandbox({ html, background, zoom = false }: { html: string; background: string; zoom?: boolean }) {
  return <WebView source={{ html, baseUrl: 'about:blank' }} style={{ flex: 1, backgroundColor: background }}
    originWhitelist={['*']} javaScriptEnabled={false} incognito cacheEnabled={false} domStorageEnabled={false}
    thirdPartyCookiesEnabled={false} allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
    javaScriptCanOpenWindowsAutomatically={false} mixedContentMode="never" setSupportMultipleWindows
    setBuiltInZoomControls={zoom} setDisplayZoomControls={false} scalesPageToFit={zoom} onOpenWindow={() => undefined}
    onShouldStartLoadWithRequest={request => request.url === 'about:blank'} />
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.lg, overflow: 'hidden' },
  bar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.sm, paddingVertical: 4, backgroundColor: colors.surfaceStrong,
  },
  label: { ...type.caption, fontSize: 11, fontWeight: '600', color: colors.muted, letterSpacing: 0.5 },
  expand: { padding: 2 },
  webWrap: { backgroundColor: colors.surface },
  viewer: { flex: 1 },
  viewerBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  viewerTitle: { fontSize: 13, color: colors.ink },
  viewerButton: { padding: spacing.xs },
})
