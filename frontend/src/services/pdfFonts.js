// Lazy-loaded Unicode TrueType fonts (DejaVu Sans — Bitstream Vera / DejaVu
// open-source license, see src/assets/fonts/DEJAVU-LICENSE.txt).
// Imported dynamically by pdf.js so zero bytes are added to the initial bundle.

import regularDataUrl from '../assets/fonts/DejaVuSans.ttf?inline'
import boldDataUrl from '../assets/fonts/DejaVuSans-Bold.ttf?inline'
import obliqueDataUrl from '../assets/fonts/DejaVuSans-Oblique.ttf?inline'

function stripDataUrlPrefix(value) {
  const comma = value.indexOf(',')
  return comma >= 0 ? value.slice(comma + 1) : value
}

export const PDF_FONT_FAMILY = 'DejaVuSans'

export function registerPdfFonts(doc) {
  doc.addFileToVFS('DejaVuSans.ttf', stripDataUrlPrefix(regularDataUrl))
  doc.addFont('DejaVuSans.ttf', PDF_FONT_FAMILY, 'normal')

  doc.addFileToVFS('DejaVuSans-Bold.ttf', stripDataUrlPrefix(boldDataUrl))
  doc.addFont('DejaVuSans-Bold.ttf', PDF_FONT_FAMILY, 'bold')

  doc.addFileToVFS('DejaVuSans-Oblique.ttf', stripDataUrlPrefix(obliqueDataUrl))
  doc.addFont('DejaVuSans-Oblique.ttf', PDF_FONT_FAMILY, 'italic')
}
