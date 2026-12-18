/**
 * What the Toolpath API reads: the Engine's `SOURCE_EXTENSIONS`, kept here by hand. The upload
 * picker filters to them, and the server's imports send only these as parts.
 */
export const CAD_EXTENSIONS =
  '.step,.stp,.x_t,.x_b,.xmt_txt,.xmt_bin,.sldprt,.catpart,.prt,.igs,.iges,.ipt,.par,.sat,.sab,.3dm'

/** Whether a file is one the picker would offer: a dropped or imported file is held to the same list. */
export const isCadFile = (file: { name: string }): boolean => {
  const dot = file.name.lastIndexOf('.')
  return dot >= 0 && CAD_EXTENSIONS.split(',').includes(file.name.slice(dot).toLowerCase())
}
