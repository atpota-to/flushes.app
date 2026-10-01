import FlushesKit
import SwiftUI

/// When an account flushes over a day, from `src/components/DailyRhythm.tsx`:
/// 24 spokes round a ring, midnight at the top, each as long as that hour is
/// busy against the busiest. The hole in the middle names the peak hour.
struct ProfileDailyRhythm: View {
    let rhythm: DayRhythm
    var loading = false

    // The dial's geometry in viewBox units, as on the website.
    static let box: CGFloat = 280
    static let centre: CGFloat = box / 2
    static let innerRadius: CGFloat = 62
    static let outerRadius: CGFloat = 100
    static let labelGap: CGFloat = 8
    static let tickHalfHeight: CGFloat = 6
    static let labelRadiusSide: CGFloat = outerRadius + labelGap
    static let labelRadiusVertical: CGFloat = outerRadius + labelGap + tickHalfHeight
    static let spokeWidth: CGFloat = 10
    static let minSpoke: CGFloat = 7
    static let dialLabels = [0, 6, 12, 18]
    /// The dial's largest rendered width.
    static let maxWidth: CGFloat = 256

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                ProfileHeadingEmoji(emoji: "🕐", size: 32)
                Text("Daily rhythm")
                    .font(.headline3)
                    .foregroundStyle(Palette.ink)
                    .accessibilityAddTraits(.isHeader)
            }

            Group {
                if loading {
                    SkeletonBlock(width: Self.maxWidth, height: Self.maxWidth)
                        .profileLoadingStatus("Loading daily rhythm")
                } else {
                    dial
                }
            }
            .frame(maxWidth: .infinity)

            (Text("Every flush, by the hour it landed in ")
                + Text("your").fontWeight(.bold).foregroundStyle(Palette.ink)
                + Text(" time zone."))
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 20)
    }

    private var dial: some View {
        Canvas { context, size in
            draw(&context, size: size)
        }
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: Self.maxWidth)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(rhythm.accessibilityDescription)
        .accessibilityAddTraits(.isImage)
    }

    /// What goes in the hole: the peak hour, or the count when every hour is
    /// tied at one, or "None / yet" when there is nothing.
    private var hollow: (value: String, label: String, small: Bool) {
        guard let peak = rhythm.peakHour, rhythm.total > 0 else { return ("None", "yet", true) }
        if rhythm.max <= 1 {
            return (String(rhythm.total), rhythm.total == 1 ? "flush" : "flushes", false)
        }
        return (DayRhythm.hourLabel(peak), "busiest", false)
    }

    /// Polar to cartesian with midnight at the top, running clockwise.
    private static func point(_ hour: Int, _ radius: CGFloat) -> CGPoint {
        let angle = Double(hour) / Double(DayRhythm.buckets) * .pi * 2
        return CGPoint(x: centre + radius * CGFloat(sin(angle)), y: centre - radius * CGFloat(cos(angle)))
    }

    private func draw(_ context: inout GraphicsContext, size: CGSize) {
        let side = min(size.width, size.height)
        let scale = side / Self.box
        let origin = CGPoint(x: (size.width - side) / 2, y: (size.height - side) / 2)
        func place(_ p: CGPoint) -> CGPoint {
            CGPoint(x: origin.x + p.x * scale, y: origin.y + p.y * scale)
        }
        let stroke = StrokeStyle(lineWidth: Self.spokeWidth * scale, lineCap: .round)

        // Every hour's track first, so the data sits on top of it.
        for hour in 0..<DayRhythm.buckets {
            var track = Path()
            track.move(to: place(Self.point(hour, Self.innerRadius)))
            track.addLine(to: place(Self.point(hour, Self.outerRadius)))
            context.stroke(track, with: .color(Palette.skeleton), style: stroke)
        }

        let highlight = rhythm.highlight
        for (hour, count) in rhythm.hours.enumerated() where count > 0 {
            let share = rhythm.max > 0 ? min(1, CGFloat(count) / CGFloat(rhythm.max)) : 0
            let length = max(Self.minSpoke, (Self.outerRadius - Self.innerRadius) * share)
            var spoke = Path()
            spoke.move(to: place(Self.point(hour, Self.innerRadius)))
            spoke.addLine(to: place(Self.point(hour, Self.innerRadius + length)))
            context.stroke(spoke, with: .color(hour == highlight ? Palette.level(3) : Palette.sky), style: stroke)
        }

        for hour in Self.dialLabels {
            let beside = hour == 6 || hour == 18
            let at = place(Self.point(hour, beside ? Self.labelRadiusSide : Self.labelRadiusVertical))
            let anchor: UnitPoint = hour == 6 ? .leading : (hour == 18 ? .trailing : .center)
            context.draw(
                Text(DayRhythm.hourLabel(hour))
                    .font(.system(size: 13 * scale, weight: .bold, design: .rounded))
                    .foregroundStyle(Palette.ink3),
                at: at,
                anchor: anchor
            )
        }

        let middle = hollow
        context.draw(
            Text(middle.value)
                .font(.system(size: (middle.small ? 18 : 34) * scale, weight: .bold, design: .rounded))
                .foregroundStyle(middle.small ? Palette.ink3 : Palette.ink),
            at: place(CGPoint(x: Self.centre, y: Self.centre + (middle.small ? -8 : -4))),
            anchor: .center
        )
        context.draw(
            Text(middle.label)
                .font(.system(size: 13 * scale, weight: .bold, design: .rounded))
                .foregroundStyle(Palette.ink3),
            at: place(CGPoint(x: Self.centre, y: Self.centre + (middle.small ? 12 : 24))),
            anchor: .center
        )
    }
}

/// A year of flushes as a heat map, from `src/components/ContributionGraph.tsx`.
/// One image to VoiceOver, described in a sentence, rather than 371 cells. The
/// grid scrolls inside its card and opens on the recent end.
struct ProfileContributionGraph: View {
    let days: [DayCount]
    let today: Date
    var loading = false

    static let cell: CGFloat = 12
    static let gap: CGFloat = 3
    static let pitch: CGFloat = cell + gap
    static let cellRadius: CGFloat = 4
    static let weekdayWidth: CGFloat = 12
    /// Sunday first, naming only Monday, Wednesday and Friday.
    static let weekdayLabels = ["", "M", "", "W", "", "F", ""]

    var body: some View {
        Group {
            if loading {
                skeleton
            } else {
                content(ContributionGraph(days: days, today: today))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(radius: Radius.lg, padding: 16)
    }

    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                SkeletonBlock(width: 96, height: 10)
                SkeletonBlock(height: 7 * Self.cell + 6 * Self.gap)
            }
            .padding(.vertical, 12)
            .padding(.horizontal, 4)
            HStack(spacing: 16) {
                SkeletonBlock(width: 200, height: 13)
                SkeletonBlock(width: 100, height: 13)
            }
        }
        .profileLoadingStatus("Loading flush activity")
    }

    @ViewBuilder private func content(_ graph: ContributionGraph) -> some View {
        if graph.weeks.isEmpty {
            Text("Activity graph unavailable.")
                .font(.flushes(.subheadline, .semibold))
                .foregroundStyle(Palette.ink2)
        } else {
            VStack(alignment: .leading, spacing: 16) {
                ScrollView(.horizontal) {
                    plot(graph)
                        .padding(.vertical, 12)
                        .padding(.horizontal, 4)
                }
                .scrollIndicators(.hidden)
                .defaultScrollAnchor(.trailing)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(graph.accessibilityDescription)
                .accessibilityAddTraits(.isImage)

                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: 16) {
                        stats(graph)
                        Spacer(minLength: 0)
                        legend
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        stats(graph)
                        legend
                    }
                }
            }
        }
    }

    private func plot(_ graph: ContributionGraph) -> some View {
        let width = CGFloat(graph.weeks.count) * Self.pitch - Self.gap
        let height = 7 * Self.pitch - Self.gap
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Color.clear.frame(width: Self.weekdayWidth, height: 1)
                ZStack(alignment: .topLeading) {
                    ForEach(graph.monthLabels, id: \.self) { month in
                        Text(month.label)
                            .fixedSize()
                            .offset(x: CGFloat(month.weekIndex) * Self.pitch)
                    }
                }
                .frame(width: width, alignment: .leading)
            }
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .trailing, spacing: Self.gap) {
                    ForEach(0..<7, id: \.self) { row in
                        Text(Self.weekdayLabels[row])
                            .frame(width: Self.weekdayWidth, height: Self.cell, alignment: .trailing)
                    }
                }
                Canvas { context, _ in
                    for (column, week) in graph.weeks.enumerated() {
                        for (row, cell) in week.cells.enumerated() {
                            guard let cell else { continue }
                            let rect = CGRect(
                                x: CGFloat(column) * Self.pitch,
                                y: CGFloat(row) * Self.pitch,
                                width: Self.cell,
                                height: Self.cell
                            )
                            context.fill(
                                Path(roundedRect: rect, cornerRadius: Self.cellRadius, style: .continuous),
                                with: .color(Palette.level(cell.level))
                            )
                        }
                    }
                }
                .frame(width: width, height: height)
            }
        }
        .font(.system(size: 10, weight: .bold, design: .rounded))
        .foregroundStyle(Palette.ink3)
        .padding(.trailing, 12)
    }

    /// "120 flushes in the last year · 64 active days · busiest 6 in a day".
    private func stats(_ graph: ContributionGraph) -> some View {
        Text(graph.footer)
            .font(.flushes(.footnote, .semibold))
            .foregroundStyle(Palette.ink2)
            .monospacedDigit()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityLabel(graph.footer.replacingOccurrences(of: " · ", with: ", "))
    }

    private var legend: some View {
        HStack(spacing: 8) {
            Text("Less")
            HStack(spacing: Self.gap) {
                ForEach(0..<5, id: \.self) { level in
                    RoundedRectangle(cornerRadius: Self.cellRadius, style: .continuous)
                        .fill(Palette.level(level))
                        .frame(width: Self.cell, height: Self.cell)
                }
            }
            Text("More")
        }
        .font(.flushes(.caption2, .bold))
        .foregroundStyle(Palette.ink3)
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Shade key, lightest to darkest: \(ContributionGraph.levelTitles.joined(separator: ", ")).")
    }
}

/// The bar chart in "Flushing Statistics", from the profile page: days, weeks
/// or months by how much history there is, one image to VoiceOver.
struct ProfileActivityChart: View {
    let chart: ActivityChart

    @Environment(\.horizontalSizeClass) private var sizeClass

    /// The pills under either end name the window, so the right-hand one is
    /// the last bucket's end rather than its start.
    static func rangeLabels(_ chart: ActivityChart) -> (String, String)? {
        guard let first = chart.buckets.first, let last = chart.buckets.last else { return nil }
        if chart.granularity == .month {
            return (RollUp.formatMonthKey(first.key, withYear: true), RollUp.formatMonthKey(last.key, withYear: true))
        }
        return (RollUp.formatDayKey(first.key), RollUp.formatDayKey(last.endKey))
    }

    static func accessibilityDescription(_ chart: ActivityChart) -> String {
        let range = rangeLabels(chart) ?? ("", "")
        let unit = chart.granularity.rawValue
        return "Flushes per \(unit), \(range.0) to \(range.1). Busiest \(unit): \(chart.max) \(chart.max == 1 ? "flush" : "flushes")."
    }

    var body: some View {
        let dense = chart.buckets.count > ProfileModel.denseChartBars
        let wellHeight: CGFloat = sizeClass == .regular ? 216 : 176
        let plotHeight = wellHeight - 24
        let range = Self.rangeLabels(chart) ?? ("", "")

        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .bottom, spacing: dense ? 3 : 4) {
                ForEach(chart.buckets) { bucket in
                    bar(bucket, plotHeight: plotHeight, dense: dense)
                }
            }
            .frame(maxWidth: .infinity, minHeight: plotHeight, maxHeight: plotHeight, alignment: .bottom)
            .padding(12)
            .background(
                RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
                    .fill(Palette.skySofter)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
                            .stroke(Palette.shadowTint, lineWidth: 2)
                            .blur(radius: 1)
                            .offset(y: 1.5)
                            .mask(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                    )
            )
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.accessibilityDescription(chart))
            .accessibilityAddTraits(.isImage)

            HStack(spacing: 8) {
                legendPill(range.0)
                Spacer(minLength: 0)
                legendPill(range.1)
            }
        }
    }

    @ViewBuilder private func bar(_ bucket: ActivityChart.Bucket, plotHeight: CGFloat, dense: Bool) -> some View {
        let minWidth: CGFloat = dense ? 4 : 6
        if bucket.count == 0 {
            Color.clear
                .frame(minWidth: minWidth, maxWidth: .infinity)
                .frame(height: 0)
        } else {
            let share = min(1, CGFloat(bucket.count) / CGFloat(max(1, chart.max)))
            Capsule()
                .fill(Palette.sky)
                .frame(minWidth: minWidth, maxWidth: .infinity)
                .frame(height: max(4, plotHeight * share))
        }
    }

    private func legendPill(_ text: String) -> some View {
        Text(text)
            .font(.flushes(.caption, .bold))
            .foregroundStyle(Palette.ink2)
            .lineLimit(1)
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .background(Capsule().fill(Palette.skySoft))
    }
}
