import XCTest

// StinkDoku on-device UI tests.
//
// These drive the real app's WKWebView through its accessibility tree. The board is an
// ARIA grid: <div role="grid"> > <div role="row"> > <button role="gridcell"
// aria-label="Row R, column C, empty|X|dragon, colored area N">; controls have stable
// labels; level / dragon-count / modal text is exposed as staticTexts.
//
// Each test launches with UITEST_RESET_STATE=1 (see AppDelegate.swift), so it starts from a
// fresh first-run state regardless of a previous test's saved progress. If the app opens on
// Home all the same (an upgraded save), the tests reach level 1 through the level map.
//
// SAFETY (production data): the same hook points the app's API base at a dead
// loopback address, so a test can never reach https://play.stinkdoku.com. These
// tests must still NEVER tap "Delete my data" (or any online/account action) —
// that button only exists once a device credential exists, and the tests do not
// create one.
final class AppUITests: XCTestCase {

    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app = XCUIApplication()
        app.launchEnvironment["UITEST_RESET_STATE"] = "1"
    }

    override func tearDownWithError() throws {
        app = nil
    }

    // MARK: - Helpers

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func any(_ format: String, _ arg: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: format, arg)).firstMatch
    }

    // The board is a real ARIA grid (grid > row > gridcell), so every cell is in
    // the accessibility tree with a label like "Row 3, column 2, empty, colored area 1"
    // (state is "empty", "X" or "dragon"). Tests find cells by that label, never by coordinates.
    private let boardSize = 5

    private var grid: XCUIElement {
        any("label == %@", "Dragon puzzle grid")
    }

    private func cell(_ row: Int, _ col: Int) -> XCUIElement {
        any("label BEGINSWITH %@", "Row \(row), column \(col),")
    }

    // "empty" / "X" / "dragon", read from the cell's current label.
    private func cellState(_ row: Int, _ col: Int) -> String {
        let label = cell(row, col).label
        let parts = label.components(separatedBy: ", ")
        return parts.count > 2 ? parts[2] : label
    }

    private func waitForCellState(_ row: Int, _ col: Int, _ state: String, timeout: TimeInterval = 5) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if cell(row, col).exists && cellState(row, col) == state { return true }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return false
    }

    // Polls until the app window's aspect matches the requested orientation.
    private func waitForWindow(landscape: Bool, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let f = app.windows.firstMatch.frame
            if (f.width > f.height) == landscape { return true }
            Thread.sleep(forTimeInterval: 0.3)
        }
        return false
    }

    // A double-tap places a dragon (a hold does nothing); a single tap marks a claw.
    private func tapCell(_ row: Int, _ col: Int) {
        let target = cell(row, col)
        XCTAssertTrue(target.waitForExistence(timeout: 10), "cell Row \(row), column \(col) not in the accessibility tree")
        target.tap()
        Thread.sleep(forTimeInterval: 0.5)
    }

    private func buttonContaining(_ text: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func textContaining(_ text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    // Whatever progress the app starts with (a fresh install opens on the first tutorial level, an upgraded
    // one on Home), get to that board, "Tutorial 1", through the level map. It is stored level 1: the first
    // ten stored levels are the tutorial and stored level 11 is named "Level 1".
    private func launchFresh() {
        app.launch()
        if !grid.waitForExistence(timeout: 40) {
            let levels = buttonContaining("All levels")
            XCTAssertTrue(levels.waitForExistence(timeout: 20), "neither the board nor Home appeared after launch")
            levels.tap()
            let tile = any("label BEGINSWITH %@", "Tutorial 1,")
            XCTAssertTrue(tile.waitForExistence(timeout: 10), "Tutorial 1 tile missing on the map")
            tile.tap()
            XCTAssertTrue(grid.waitForExistence(timeout: 20), "level 1 board did not appear")
        }
    }

    // The win sheet differs by progress: first win, or the flames sheet.
    private func waitForWin(timeout: TimeInterval = 40) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if textContaining("first level is done").exists || textContaining("on fire").exists
                || textContaining("cozy").exists { return true }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return false
    }

    private func placeDragon(_ row: Int, _ col: Int) {
        let target = cell(row, col)
        XCTAssertTrue(target.waitForExistence(timeout: 10), "cell Row \(row), column \(col) not in the accessibility tree")
        target.doubleTap()
        XCTAssertTrue(waitForCellState(row, col, "dragon"), "Row \(row), column \(col) did not become a dragon")
        Thread.sleep(forTimeInterval: 0.5)
    }

    // Level 1 (5x5) dragons, 1-based: Row 1 col 5, Row 2 col 3, Row 3 col 1, Row 4 col 4, Row 5 col 2.
    private func solveLevel1() {
        placeDragon(1, 5)
        placeDragon(2, 3)
        placeDragon(3, 1)
        placeDragon(4, 4)
        placeDragon(5, 2)
    }

    // MARK: - Tests

    func test01_launchBoardAppears() {
        launchFresh()
        XCTAssertTrue(textContaining("Tutorial 1").exists, "level label should be visible")
        shot("01-launch")
    }

    // Every board cell must be reachable (VoiceOver / XCUITest), not just the grid.
    func test01b_boardCellsInAccessibilityTree() {
        launchFresh()
        for row in 1...boardSize {
            for col in 1...boardSize {
                XCTAssertTrue(cell(row, col).waitForExistence(timeout: 5),
                              "Row \(row), column \(col) missing from the accessibility tree")
                XCTAssertEqual(cellState(row, col), "empty", "Row \(row), column \(col) should start empty")
            }
        }
        shot("01b-cells-in-tree")
    }

    func test02_doubleTapPlacesDragon() {
        launchFresh()
        XCTAssertTrue(app.staticTexts["0 / 5 dragons"].waitForExistence(timeout: 10), "a new board starts at 0 / 5 dragons")
        placeDragon(1, 5)
        XCTAssertTrue(app.staticTexts["1 / 5 dragons"].waitForExistence(timeout: 5),
                      "dragon counter should read 1 / 5 dragons")
        shot("02-dragon-counter")
    }

    func test03_undoPauseResumeRestart() {
        launchFresh()
        placeDragon(1, 5)
        XCTAssertTrue(app.staticTexts["1 / 5 dragons"].waitForExistence(timeout: 5))

        buttonContaining("Undo").tap()
        XCTAssertTrue(app.staticTexts["0 / 5 dragons"].waitForExistence(timeout: 5),
                      "undo should remove the dragon")

        buttonContaining("Pause").tap()
        XCTAssertTrue(buttonContaining("Resume").waitForExistence(timeout: 5))
        shot("03-paused")
        buttonContaining("Resume").tap()
        XCTAssertTrue(buttonContaining("Pause").waitForExistence(timeout: 5))

        // Row 1, column 5 holds a claw after the undo (a double-tap there would only clear and re-mark it),
        // so the dragon for the restart check goes on a fresh square.
        placeDragon(2, 3)
        buttonContaining("Restart").tap()
        let yes = app.buttons["Yes, restart"]
        XCTAssertTrue(yes.waitForExistence(timeout: 5), "restart confirm modal expected")
        yes.tap()
        XCTAssertTrue(app.staticTexts["0 / 5 dragons"].waitForExistence(timeout: 5))
        shot("03-restarted")
    }

    func test04_winThenLevelMap() {
        launchFresh()
        solveLevel1()
        XCTAssertTrue(waitForWin(), "win sheet expected after solving level 1")
        shot("04-win")

        // The win sheet's "See all levels" opens the level map (the first-win sheet has no such
        // button, so close the picture reveal and use Home instead).
        let all = buttonContaining("See all levels")
        if all.waitForExistence(timeout: 5) {
            all.tap()
        } else {
            let skip = buttonContaining("Skip")
            if skip.waitForExistence(timeout: 3) { skip.tap() }
            let home = buttonContaining("Home")
            XCTAssertTrue(home.waitForExistence(timeout: 10), "no way off the win screen")
            home.tap()
            XCTAssertTrue(buttonContaining("All levels").waitForExistence(timeout: 5))
            buttonContaining("All levels").tap()
        }
        XCTAssertTrue(app.staticTexts["Dragon levels"].waitForExistence(timeout: 10))
        shot("04-levels")
        buttonContaining("Back").tap()
    }

    // Every iPhone is locked to portrait (StinkDokuBridgeViewController), the folding iPhone's closed
    // screen included; iPad rotates. The folding iPhone's simulator does not turn the interface when
    // XCUIDevice sets the orientation, so on it this is checked by hand.
    private var isFoldingPhone: Bool {
        let name = ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] ?? UIDevice.current.name
        return name.contains("Duo")
    }

    func test05_rotation() throws {
        try XCTSkipIf(isFoldingPhone, "rotation on the folding iPhone is checked by hand")
        let rotatesToLandscape = UIDevice.current.userInterfaceIdiom == .pad
        launchFresh()
        XCTAssertTrue(waitForWindow(landscape: false), "should start in portrait")
        shot("05-portrait")

        XCUIDevice.shared.orientation = .landscapeLeft
        if rotatesToLandscape {
            XCTAssertTrue(waitForWindow(landscape: true), "window should become landscape")
            XCTAssertTrue(textContaining("Tutorial 1").waitForExistence(timeout: 10),
                          "level should survive rotation")
            Thread.sleep(forTimeInterval: 1.5) // let the rotation animation finish before the shot
            shot("05-landscape")

            XCUIDevice.shared.orientation = .portrait
            XCTAssertTrue(waitForWindow(landscape: false), "window should return to portrait")
            XCTAssertTrue(textContaining("Tutorial 1").waitForExistence(timeout: 10),
                          "level should survive rotating back")
            Thread.sleep(forTimeInterval: 1.5)
            shot("05-portrait-again")
        } else {
            XCTAssertFalse(waitForWindow(landscape: true, timeout: 5),
                           "a regular iPhone must stay in portrait")
            XCTAssertTrue(textContaining("Tutorial 1").exists, "level should still be shown")
            shot("05-still-portrait")
        }
        XCUIDevice.shared.orientation = .portrait
    }

    func test06_solveLevel1() {
        launchFresh()
        solveLevel1()
        XCTAssertTrue(waitForWin(), "level 1 should solve")
        shot("06-solved")
    }
}
