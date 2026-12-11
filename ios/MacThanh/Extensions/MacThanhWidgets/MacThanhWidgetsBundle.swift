import SwiftUI
import WidgetKit

@main
public struct MacThanhWidgetsBundle: WidgetBundle {
    public init() {}

    public var body: some Widget {
        MacThanhReadingWidget()
        MacThanhLiveActivityWidget()
    }
}
