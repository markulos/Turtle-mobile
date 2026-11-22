//  TURTLE'S COPY of expo-live-activity's widget view.
//
//  The library ships this file in its own `ios-files/`, and its config plugin
//  copies whatever is there into ios/LiveActivity/ at prebuild. There is no
//  option to point that plugin somewhere else, and editing node_modules lasts
//  until the next install — so this is the edited copy, kept in the repo, and
//  `plugins/withTurtleLiveActivity.js` writes it over the library's after the
//  library's plugin has run.
//
//  WHAT IS CHANGED, and nothing else:
//    • The COUNTDOWN moved to the TOP RIGHT and got much larger. It used to be
//      the small label ProgressView(timerInterval:) draws under its own bar —
//      bottom-left, caption-sized, which is the least prominent spot on the
//      card for the one number the card exists to show. It is now a
//      Text(timerInterval:) in the header row: 64pt, bold, COMPRESSED
//      width (the Lock Screen clock's tall, stretched-upward numerals),
//      monospaced digits so it does not jiggle as the digits change.
//    • While a timer is running there is NO progress bar. The countdown is the
//      card; a bar under it printed the same number again in a caption nobody
//      reads at arm's length. The `progress` case (the done card) keeps the
//      library's plain bar.
//  Everything else — images, padding, colours, the stretch layout — is the
//  library's, untouched, so a version bump is a re-diff rather than a rewrite.
//
//  ─── 2026-11-21: THE CARD THAT DREW NOTHING ───────────────────────────────
//
//  The first build that ever compiled this file in (the plugin-order fix of
//  2026-11-20) put a BLANK card on the Lock Screen: the system chrome drew —
//  the rounded container took the background colour we send as an attribute —
//  and the extension's content did not, not even the static word "Focus".
//  Colour was ruled out by shipping colours (preview c7889e3d): the card went
//  near-black and stayed empty.
//
//  So the cause was in THIS file, since the same extension rendered fine with
//  the library's view the day before. Two things in it were asking SwiftUI for
//  something it could not satisfy, and a widget whose layout does not settle
//  is not drawn small or clipped — it is not drawn at all:
//
//    1. the countdown carried `.fixedSize(horizontal: true)` AND
//       `.minimumScaleFactor(0.5)` — "never compress me" and "shrink to fit",
//       in an HStack whose other child holds `layoutPriority(1)`;
//    2. the bar was a `ProgressView(timerInterval:)` with `EmptyView()` for
//       both of its labels.
//
//  Both are gone. If the card comes back, the next step is to re-add them ONE
//  at a time rather than to assume which it was.

import SwiftUI
import WidgetKit

#if canImport(ActivityKit)

  struct ConditionalForegroundViewModifier: ViewModifier {
    let color: String?

    func body(content: Content) -> some View {
      if let color = color {
        content.foregroundStyle(Color(hex: color))
      } else {
        content
      }
    }
  }

  struct DebugLog: View {
    #if DEBUG
      private let message: String
      init(_ message: String) {
        self.message = message
        print(message)
      }

      var body: some View {
        Text(message)
          .font(.caption2)
          .foregroundStyle(.red)
      }
    #else
      init(_: String) {}
      var body: some View { EmptyView() }
    #endif
  }

  struct LiveActivityView: View {
    let contentState: LiveActivityAttributes.ContentState
    let attributes: LiveActivityAttributes
    @State private var imageContainerSize: CGSize?

    var progressViewTint: Color? {
      attributes.progressViewTint.map { Color(hex: $0) }
    }

    private var imageAlignment: Alignment {
      switch attributes.imageAlign {
      case "center":
        return .center
      case "bottom":
        return .bottom
      default:
        return .top
      }
    }

    private func alignedImage(imageName: String) -> some View {
      let defaultHeight: CGFloat = 64
      let defaultWidth: CGFloat = 64
      let containerHeight = imageContainerSize?.height
      let containerWidth = imageContainerSize?.width
      let hasWidthConstraint = (attributes.imageWidthPercent != nil) || (attributes.imageWidth != nil)

      let computedHeight: CGFloat? = {
        if let percent = attributes.imageHeightPercent {
          let clamped = min(max(percent, 0), 100) / 100.0
          // Use the row height as a base. Fallback to default when row height is not measured yet.
          let base = (containerHeight ?? defaultHeight)
          return base * clamped
        } else if let size = attributes.imageHeight {
          return CGFloat(size)
        } else if hasWidthConstraint {
          // Mimic CSS: when only width is set, keep height automatic to preserve aspect ratio
          return nil
        } else {
          // Mimic CSS: this works against CSS but provides a better default behavior.
          // When no width/height is set, use a default size (64pt)
          // Width will adjust automatically base on aspect ratio
          return defaultHeight
        }
      }()

      let computedWidth: CGFloat? = {
        if let percent = attributes.imageWidthPercent {
          let clamped = min(max(percent, 0), 100) / 100.0
          let base = (containerWidth ?? defaultWidth)
          return base * clamped
        } else if let size = attributes.imageWidth {
          return CGFloat(size)
        } else {
          return nil // Keep aspect fit based on height
        }
      }()

      return ZStack(alignment: .center) {
        Group {
          let fit = attributes.contentFit ?? "cover"
          switch fit {
          case "contain":
            Image.dynamic(assetNameOrPath: imageName).resizable().scaledToFit().frame(width: computedWidth, height: computedHeight)
          case "fill":
            Image.dynamic(assetNameOrPath: imageName).resizable().frame(
              width: computedWidth,
              height: computedHeight
            )
          case "none":
            Image.dynamic(assetNameOrPath: imageName).renderingMode(.original).frame(width: computedWidth, height: computedHeight)
          case "scale-down":
            if let uiImage = UIImage.dynamic(assetNameOrPath: imageName) {
              // Determine the target box. When width/height are nil, we use image's intrinsic dimension for comparison.
              let targetHeight = computedHeight ?? uiImage.size.height
              let targetWidth = computedWidth ?? uiImage.size.width
              let shouldScaleDown = uiImage.size.height > targetHeight || uiImage.size.width > targetWidth

              if shouldScaleDown {
                Image(uiImage: uiImage)
                  .resizable()
                  .scaledToFit()
                  .frame(width: computedWidth, height: computedHeight)
              } else {
                Image(uiImage: uiImage)
                  .renderingMode(.original)
                  .frame(width: min(uiImage.size.width, targetWidth), height: min(uiImage.size.height, targetHeight))
              }
            } else {
              DebugLog("⚠️[ExpoLiveActivity] assetNameOrPath couldn't resolve to UIImage")
            }
          case "cover":
            Image.dynamic(assetNameOrPath: imageName).resizable().scaledToFill().frame(
              width: computedWidth,
              height: computedHeight
            ).clipped()
          default:
            DebugLog("⚠️[ExpoLiveActivity] Unknown contentFit '\(fit)'")
          }
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: imageAlignment)
      .background(
        GeometryReader { proxy in
          Color.clear
            .onAppear {
              let s = proxy.size
              if s.width > 0, s.height > 0 { imageContainerSize = s }
            }
            .onChange(of: proxy.size) { s in
              if s.width > 0, s.height > 0 { imageContainerSize = s }
            }
        }
      )
    }

    var body: some View {
      let defaultPadding = 24

      let top = CGFloat(
        attributes.paddingDetails?.top
          ?? attributes.paddingDetails?.vertical
          ?? attributes.padding
          ?? defaultPadding
      )

      let bottom = CGFloat(
        attributes.paddingDetails?.bottom
          ?? attributes.paddingDetails?.vertical
          ?? attributes.padding
          ?? defaultPadding
      )

      let leading = CGFloat(
        attributes.paddingDetails?.left
          ?? attributes.paddingDetails?.horizontal
          ?? attributes.padding
          ?? defaultPadding
      )

      let trailing = CGFloat(
        attributes.paddingDetails?.right
          ?? attributes.paddingDetails?.horizontal
          ?? attributes.padding
          ?? defaultPadding
      )

      VStack(alignment: .leading) {
        let position = attributes.imagePosition ?? "right"
        let isStretch = position.contains("Stretch")
        let isLeftImage = position.hasPrefix("left")
        let hasImage = contentState.imageName != nil
        let effectiveStretch = isStretch && hasImage

        HStack(alignment: .top) {
          if hasImage, isLeftImage {
            if let imageName = contentState.imageName {
              alignedImage(imageName: imageName)
            }
          }

          VStack(alignment: .leading, spacing: 2) {
            Text(contentState.title)
              .font(.title2)
              .fontWeight(.semibold)
              .modifier(ConditionalForegroundViewModifier(color: attributes.titleColor))

            if let subtitle = contentState.subtitle {
              Text(subtitle)
                .font(.title3)
                .modifier(ConditionalForegroundViewModifier(color: attributes.subtitleColor))
            }

            if effectiveStretch {
              if let date = contentState.timerEndDateInMilliseconds {
                ProgressView(timerInterval: Date.toTimerInterval(miliseconds: date))
                  .tint(progressViewTint)
                  .modifier(ConditionalForegroundViewModifier(color: attributes.progressViewLabelColor))
              } else if let progress = contentState.progress {
                ProgressView(value: progress)
                  .tint(progressViewTint)
                  .modifier(ConditionalForegroundViewModifier(color: attributes.progressViewLabelColor))
              }
            }
          }.layoutPriority(1)

          // THE COUNTDOWN — top right, and the biggest thing on the card.
          //
          // Text(timerInterval:) is iOS's own self-updating timer, the same
          // mechanism the progress bar's label used: set once, counted down by
          // the system, so this still costs no per-second updates and keeps
          // running with the app backgrounded or killed.
          //
          // It takes the title's colour rather than the bar label's: it IS the
          // headline now, and the bar label colour is tuned for small text on
          // the tint.
          if !hasImage, let date = contentState.timerEndDateInMilliseconds {
            Spacer(minLength: 8)
            Text(timerInterval: Date.toTimerInterval(miliseconds: date), countsDown: true)
              // 64pt, bold, and COMPRESSED — Mark, 2026-11-20: "much larger
              // and bold so it can be read very easily … that font where the
              // numbers are stretched upward, the iPhone stretched numbers
              // font."
              //
              // That look is a WIDTH, not a typeface: SF Pro's compressed
              // width narrows each glyph while the cap height stays, so the
              // digits read as stretched upward. It is what the Lock Screen
              // clock's tall styles use, and `.width(.compressed)` (iOS 16+,
              // and this extension targets 16.0) is how SwiftUI asks for it.
              //
              // `design: .rounded` is GONE with it, and deliberately: SF Pro
              // Rounded ships no compressed width, so asking for both gets
              // the rounded face at its normal width and the instruction is
              // silently dropped. Compressed is the one that was asked for.
              .font(.system(size: 64, weight: .bold).width(.compressed))
              // Tabular figures, so the card does not re-lay out every second
              // as the digits change width.
              .monospacedDigit()
              .lineLimit(1)
              // Shrinks rather than truncating: "59:59" is wider than "9:59",
              // and a clipped countdown is worse than a slightly smaller one.
              //
              // `.fixedSize(horizontal: true)` USED TO SIT BESIDE THIS and is
              // gone on purpose — see the header. The two are contradictory
              // instructions (never compress me / shrink to fit), and a widget
              // whose layout does not settle is not drawn SMALL, it is not
              // drawn at all.
              .minimumScaleFactor(0.5)
              // HARD RIGHT, against the card's trailing edge (Mark, 2026-11-21,
              // of the first card that actually drew: "it would be even better
              // if the countdown was right side aligned").
              //
              // Two modifiers because they do different jobs: the FRAME claims
              // the rest of the row and says where the text sits in it, and
              // the alignment decides where the glyphs sit inside the text's
              // own box — `Text(timerInterval:)` reserves the width of the
              // widest time it will ever show ("59:59"), so "9:12" floats
              // inside that box and would drift left as the digits drop.
              //
              // SAFE WHERE `fixedSize` WAS NOT, and the difference is the
              // whole lesson of this file: a FLEXIBLE frame (maxWidth:
              // .infinity) offers to take whatever is spare, where fixedSize
              // DEMANDED a width while `minimumScaleFactor` promised to give
              // one up. One is a preference, the other was a contradiction.
              .multilineTextAlignment(.trailing)
              .frame(maxWidth: .infinity, alignment: .trailing)
              .modifier(ConditionalForegroundViewModifier(color: attributes.titleColor))
          }

          if hasImage, !isLeftImage { // right side (default)
            Spacer()
            if let imageName = contentState.imageName {
              alignedImage(imageName: imageName)
            }
          }
        }

        if !effectiveStretch {
          if contentState.timerEndDateInMilliseconds != nil {
            // NOTHING. The countdown in the header row IS the card, and the
            // bar under it printed the same number a second time in a caption
            // nobody can read at arm's length.
            //
            // It used to be the bar with `EmptyView()` for both of its labels,
            // which is the documented way to ask ProgressView for just the
            // track — and is one of the two suspects for the card that drew
            // nothing at all (2026-11-21). Dropping the view entirely answers
            // the duplication AND removes the suspect, where silencing its
            // labels only did the first.
            EmptyView()
          } else if let progress = contentState.progress {
            ProgressView(value: progress)
              .tint(progressViewTint)
              .modifier(ConditionalForegroundViewModifier(color: attributes.progressViewLabelColor))
          }
        }
      }
      .padding(EdgeInsets(top: top, leading: leading, bottom: bottom, trailing: trailing))
    }
  }

#endif
