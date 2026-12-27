import XCTest

final class InterruptionsTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000)

    /// The listener is playing through headphones, or the phone's own speaker.
    private func playing(isOnPhone: Bool = false) -> Interruptions {
        var interruptions = Interruptions()
        interruptions.listenerPlayed(isOnPhone: isOnPhone)
        return interruptions
    }

    /// It was playing, until an interruption began.
    private func interrupted() -> Interruptions {
        var interruptions = playing()
        XCTAssertTrue(interruptions.began(wasPlaying: true, at: start))
        return interruptions
    }

    /// The older notification says that the interruption is over, and the wait after it passes.
    private func olderEnds(_ interruptions: inout Interruptions, shouldResume: Bool) -> Interruptions.Answer? {
        guard case .wait(let number) = interruptions.olderEnded(shouldResume: shouldResume, at: start) else {
            return nil
        }
        return interruptions.waited(number, at: start + 1)
    }

    // MARK: - Carrying on

    func testCarriesOnWhenIOSRecommendsIt() {
        var interruptions = interrupted()
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
    }

    func testStaysPausedWhenIOSRecommendsThat() {
        var interruptions = interrupted()
        XCTAssertEqual(interruptions.recommended(false), .stay(.iOSSaidNo))
        // Whatever comes next for the same one.
        XCTAssertEqual(interruptions.recommended(true), .stay(.iOSSaidNo))
        XCTAssertEqual(interruptions.olderEnded(shouldResume: true, at: start), .stay(.iOSSaidNo))
    }

    func testStaysPausedForAsLongAsIOSSaysNothing() {
        let interruptions = interrupted()
        XCTAssertNil(interruptions.whyNot)
        XCTAssertFalse(interruptions.isWaiting)
        XCTAssertEqual(interruptions.since, start)
    }

    func testCarriesOnOnlyOnce() {
        var interruptions = interrupted()
        _ = interruptions.recommended(true)
        interruptions.carriedOn(isOnPhone: false)
        XCTAssertEqual(interruptions.recommended(true), .stay(.noInterruption))
        XCTAssertEqual(interruptions.olderEnded(shouldResume: true, at: start), .stay(.noInterruption))
    }

    func testDoesNotStartWithNoInterruption() {
        var neverPlayed = Interruptions()
        XCTAssertEqual(neverPlayed.recommended(true), .stay(.noInterruption))
        var interruptions = playing()
        XCTAssertEqual(interruptions.recommended(true), .stay(.noInterruption))
        XCTAssertEqual(interruptions.olderEnded(shouldResume: true, at: start), .stay(.noInterruption))
    }

    func testDoesNotStartWhatWasNotPlaying() {
        var interruptions = playing()
        interruptions.listenerPaused()
        XCTAssertTrue(interruptions.began(wasPlaying: false, at: start))
        XCTAssertEqual(interruptions.recommended(true), .stay(.wasNotPlaying))
    }

    // MARK: - The older notification

    func testFollowsTheOlderNotificationIfItIsAllThatComes() {
        var resuming = interrupted()
        XCTAssertEqual(olderEnds(&resuming, shouldResume: true), .carryOn)
        var staying = interrupted()
        XCTAssertEqual(olderEnds(&staying, shouldResume: false), .stay(.iOSDidNotSay))
        XCTAssertEqual(staying.recommended(true), .stay(.iOSDidNotSay))
    }

    func testTheRecommendationDecidesWhicheverComesFirst() {
        for (recommended, older) in [(true, false), (false, true), (true, true), (false, false)] {
            let answer: Interruptions.Answer = recommended ? .carryOn : .stay(.iOSSaidNo)

            var olderFirst = interrupted()
            guard case .wait(let number) = olderFirst.olderEnded(shouldResume: older, at: start) else {
                return XCTFail()
            }
            XCTAssertTrue(olderFirst.isWaiting)
            XCTAssertEqual(olderFirst.recommended(recommended), answer)
            XCTAssertNil(olderFirst.waited(number, at: start + 1))

            var olderLast = interrupted()
            XCTAssertEqual(olderLast.recommended(recommended), answer)
            if recommended { olderLast.carriedOn(isOnPhone: false) }
            XCTAssertNil(olderEnds(&olderLast, shouldResume: older))
        }
    }

    func testStartsNothingIfTheAppWasSuspendedDuringTheWait() {
        for seconds in [-60, 10.1, 3 * 60 * 60] as [TimeInterval] {
            var interruptions = interrupted()
            guard case .wait(let number) = interruptions.olderEnded(shouldResume: true, at: start) else {
                return XCTFail()
            }
            XCTAssertEqual(interruptions.waited(number, at: start + seconds), .stay(.tooLate))
            XCTAssertEqual(interruptions.recommended(true), .stay(.tooLate))
        }
        var slow = interrupted()
        guard case .wait(let number) = slow.olderEnded(shouldResume: true, at: start) else { return XCTFail() }
        XCTAssertEqual(slow.waited(number, at: start + 10), .carryOn)
    }

    func testBothOlderEndsHaveToSayToResume() {
        for (first, second) in [(true, false), (false, true)] {
            var interruptions = interrupted()
            guard case .wait(let before) = interruptions.olderEnded(shouldResume: first, at: start),
                  case .wait(let last) = interruptions.olderEnded(shouldResume: second, at: start) else {
                return XCTFail()
            }
            XCTAssertNil(interruptions.waited(before, at: start + 1))
            XCTAssertEqual(interruptions.waited(last, at: start + 1), .stay(.iOSDidNotSay))
        }
    }

    func testNothingIsStartedByAWaitThatWasCalledOff() {
        let changes: [(inout Interruptions) -> Void] = [
            { $0.listenerPlayed(isOnPhone: false) },
            { $0.listenerPaused() },
            { $0.outputLost() },
            { $0.forget() },
            { _ = $0.began(wasPlaying: false, at: Date()) },
            { _ = $0.recommended(false) },
            { $0.listenerRefused(isOnPhone: false, at: Date()) }
        ]
        for change in changes {
            var interruptions = interrupted()
            guard case .wait(let number) = interruptions.olderEnded(shouldResume: true, at: start) else {
                return XCTFail()
            }
            change(&interruptions)
            XCTAssertFalse(interruptions.isWaiting)
            XCTAssertNil(interruptions.waited(number, at: start + 1))
        }
    }

    // MARK: - How it begins

    func testIsOneInterruptionHoweverManyTimesItIsTold() {
        var interruptions = interrupted()
        // It has been paused by now.
        XCTAssertFalse(interruptions.began(wasPlaying: false, at: start + 0.1))
        XCTAssertFalse(interruptions.began(wasPlaying: false, at: start + 60))
        XCTAssertEqual(interruptions.number, 1)
        XCTAssertEqual(interruptions.since, start)
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
    }

    func testARepeatNeverLetsItCarryOnWhereItWasNotTo() {
        var interruptions = playing()
        interruptions.listenerPaused()
        _ = interruptions.began(wasPlaying: false, at: start)
        XCTAssertFalse(interruptions.began(wasPlaying: true, at: start + 1))
        XCTAssertEqual(interruptions.recommended(true), .stay(.wasNotPlaying))
    }

    func testASecondOneThatBeginsAsTheFirstEndsKeepsItPaused() {
        var interruptions = interrupted()
        guard case .wait(let number) = interruptions.olderEnded(shouldResume: true, at: start) else { return XCTFail() }
        XCTAssertFalse(interruptions.began(wasPlaying: false, at: start + 10))
        XCTAssertNil(interruptions.waited(number, at: start + 1))
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
    }

    func testIsAnotherInterruptionOnceTheOneBeforeIsOver() {
        var interruptions = interrupted()
        _ = interruptions.recommended(false)
        // A late repeat of the first looks like this too, so it can't start anything.
        XCTAssertTrue(interruptions.began(wasPlaying: false, at: start + 1))
        XCTAssertEqual(interruptions.recommended(true), .stay(.wasNotPlaying))

        interruptions.listenerPlayed(isOnPhone: false)
        XCTAssertTrue(interruptions.began(wasPlaying: true, at: start + 60))
        XCTAssertEqual(interruptions.number, 3)
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
    }

    func testCarriesOnThoughThePlayerPausedItselfFirst() {
        for seconds in [-0.5, 0, 0.5, 2] as [TimeInterval] {
            var interruptions = playing()
            interruptions.pausedItself(at: start)
            _ = interruptions.began(wasPlaying: false, at: start + seconds)
            XCTAssertEqual(interruptions.recommended(true), .carryOn)
        }
    }

    func testDoesNotTakeAnInterruptionForTheCauseOfAPauseLongBefore() {
        var interruptions = playing()
        interruptions.pausedItself(at: start)
        _ = interruptions.began(wasPlaying: false, at: start + 2.1)
        XCTAssertEqual(interruptions.recommended(true), .stay(.wasNotPlaying))
    }

    func testDoesNotTakeAPauseThatTheListenerThenMadeForAnInterruption() {
        var interruptions = playing()
        interruptions.pausedItself(at: start)
        interruptions.listenerPaused()
        _ = interruptions.began(wasPlaying: false, at: start + 0.1)
        XCTAssertEqual(interruptions.recommended(true), .stay(.wasNotPlaying))
    }

    func testStaysPausedIfIOSDidNotSayClearlyThatItWasInterruptedWhicheverComesFirst() {
        for isClear in [true, false] {
            var interruptions = playing()
            _ = interruptions.began(wasPlaying: true, isClear: isClear, at: start)
            _ = interruptions.began(wasPlaying: false, isClear: !isClear, at: start + 0.1)
            XCTAssertEqual(interruptions.recommended(true), .stay(.unclear))
        }
    }

    // MARK: - The listener

    func testThePauseOfTheListenerStandsWheneverItIsMade() {
        var during = interrupted()
        during.listenerPaused()
        XCTAssertEqual(during.recommended(true), .stay(.listenerPaused))
        XCTAssertEqual(during.olderEnded(shouldResume: true, at: start), .stay(.listenerPaused))

        var after = interrupted()
        _ = after.recommended(true)
        after.carriedOn(isOnPhone: false)
        after.listenerPaused()
        XCTAssertEqual(after.recommended(true), .stay(.noInterruption))
    }

    func testTheListenerCanPlayWithNoWordFromIOSAndThatEndsTheInterruption() {
        var interruptions = interrupted()
        interruptions.listenerPlayed(isOnPhone: false)
        XCTAssertNil(interruptions.since)
        XCTAssertEqual(interruptions.recommended(true), .stay(.noInterruption))
        // Nor does it pause what they have played.
        XCTAssertEqual(interruptions.recommended(false), .stay(.noInterruption))
    }

    func testCarriesOnWhereIOSRefusedTheListenerTheAudio() {
        var paused = playing()
        paused.listenerPaused()
        paused.listenerRefused(isOnPhone: false, at: start)
        XCTAssertEqual(paused.recommended(true), .carryOn)

        // They had paused it during the call, then changed their mind.
        var during = interrupted()
        during.listenerPaused()
        during.listenerRefused(isOnPhone: false, at: start + 5)
        XCTAssertEqual(during.number, 1)
        XCTAssertEqual(during.since, start)
        XCTAssertEqual(during.recommended(true), .carryOn)
    }

    func testDoesNotCarryOnWhereTheListenerWasRefusedAndThenPaused() {
        var interruptions = playing()
        interruptions.listenerRefused(isOnPhone: false, at: start)
        interruptions.listenerPaused()
        XCTAssertEqual(interruptions.recommended(true), .stay(.listenerPaused))
    }

    func testTriesAgainAfterIOSRefusesOnlyOnAnotherWordFromIOS() {
        var interruptions = interrupted()
        guard case .wait(let number) = interruptions.olderEnded(shouldResume: true, at: start) else { return XCTFail() }
        // Refused, as a call has begun since. Nothing is told of that.
        XCTAssertEqual(interruptions.waited(number, at: start + 1), .carryOn)
        XCTAssertNil(interruptions.waited(number, at: start + 1))
        XCTAssertFalse(interruptions.isWaiting)
        XCTAssertFalse(interruptions.began(wasPlaying: false, at: start + 5))
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
    }

    func testNothingCarriesOnOnceItIsForgotten() {
        var interruptions = interrupted()
        interruptions.forget()
        XCTAssertEqual(interruptions.recommended(true), .stay(.noInterruption))

        interruptions.pausedItself(at: start)
        interruptions.forget()
        _ = interruptions.began(wasPlaying: false, at: start)
        XCTAssertEqual(interruptions.recommended(true), .stay(.wasNotPlaying))
    }

    // MARK: - A lost output

    /// Headphones are unplugged, or Bluetooth is lost, and the sound moves to the phone's speaker.
    private func loseOutput(_ interruptions: inout Interruptions, isPlaying: Bool = false) -> Bool {
        interruptions.outputChanged(isOldGone: true, wasOnPhone: false, isOnPhone: true, isPlaying: isPlaying)
    }

    /// Each of these can come on its own, in any order with the others. None of them may lead to the speaker.
    func testNeverCarriesOnAfterALostOutputWheneverThatComes() {
        typealias Event = (inout Interruptions) -> Void
        let start = self.start
        let events: [Event] = [
            { $0.pausedItself(at: start) },
            { _ = $0.began(wasPlaying: true, at: start) },
            { _ = $0.began(wasPlaying: true, at: start + 0.1) },
            { _ = self.loseOutput(&$0) }
        ]
        for order in permutations(events) {
            var interruptions = playing()
            order.forEach { $0(&interruptions) }
            XCTAssertFalse(interruptions.mayStart(isOnPhone: true))
            XCTAssertFalse(interruptions.mayStart(isOnPhone: false))
            var older = interruptions
            XCTAssertNotEqual(interruptions.recommended(true), .carryOn)
            XCTAssertNil(olderEnds(&older, shouldResume: true))
            // Nor for one that begins and ends later.
            _ = interruptions.began(wasPlaying: true, at: start + 60)
            XCTAssertEqual(interruptions.recommended(true), .stay(.outputLost))
        }
    }

    private func permutations<T>(_ items: [T]) -> [[T]] {
        guard items.count > 1 else { return [items] }
        return items.indices.flatMap { index -> [[T]] in
            var rest = items
            let item = rest.remove(at: index)
            return permutations(rest).map { [item] + $0 }
        }
    }

    func testOnlyTheListenerCanPlayAfterALostOutputAndThenOnTheSpeakerToo() {
        var interruptions = playing()
        XCTAssertTrue(loseOutput(&interruptions, isPlaying: true))
        // Connected again.
        XCTAssertFalse(interruptions.outputChanged(
            isOldGone: false, wasOnPhone: true, isOnPhone: false, isPlaying: false
        ))
        XCTAssertFalse(interruptions.mayStart(isOnPhone: false))

        interruptions.listenerPlayed(isOnPhone: true)
        XCTAssertTrue(interruptions.mayStart(isOnPhone: true))
        _ = interruptions.began(wasPlaying: true, at: start)
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
    }

    func testSwitchingBetweenConnectedHeadphonesAndCarKeepsPlayingButLosingTheCarStillPauses() {
        var interruptions = playing()
        XCTAssertFalse(interruptions.outputChanged(
            isOldGone: false, wasOnPhone: false, isOnPhone: false, isPlaying: true
        ))
        XCTAssertTrue(interruptions.mayStart(isOnPhone: false))

        XCTAssertTrue(loseOutput(&interruptions, isPlaying: true))
        XCTAssertFalse(interruptions.mayStart(isOnPhone: true))
        XCTAssertFalse(interruptions.mayStart(isOnPhone: false))
    }

    func testAnOutputThatHasGoneIsLostThoughThereIsAnotherOrItIsNotKnownWhatItWas() {
        var toAnother = playing()
        XCTAssertTrue(toAnother.outputChanged(
            isOldGone: true, wasOnPhone: false, isOnPhone: false, isPlaying: true
        ))
        var unknown = playing(isOnPhone: true)
        XCTAssertTrue(unknown.outputChanged(isOldGone: true, wasOnPhone: nil, isOnPhone: true, isPlaying: true))
    }

    func testAMoveToTheSpeakerIsALostOutputWhateverTheReason() {
        var interruptions = playing()
        XCTAssertTrue(interruptions.outputChanged(
            isOldGone: false, wasOnPhone: nil, isOnPhone: true, isPlaying: true
        ))
        XCTAssertFalse(interruptions.mayStart(isOnPhone: true))
    }

    func testOtherChangesOfOutputAreNotALostOne() {
        var interruptions = playing(isOnPhone: true)
        // Something that it wasn't playing through has gone.
        XCTAssertFalse(interruptions.outputChanged(
            isOldGone: true, wasOnPhone: true, isOnPhone: true, isPlaying: true
        ))
        // Headphones are connected, then are the ones that can be lost.
        XCTAssertFalse(interruptions.outputChanged(
            isOldGone: false, wasOnPhone: true, isOnPhone: false, isPlaying: true
        ))
        XCTAssertTrue(interruptions.mayStart(isOnPhone: false))
        XCTAssertFalse(interruptions.mayStart(isOnPhone: true))
    }

    func testACallThatUsesTheSpeakerIsNotALostOutputUnlessItIsStillInUseAfterwards() {
        var interruptions = interrupted()
        XCTAssertFalse(interruptions.outputChanged(
            isOldGone: false, wasOnPhone: false, isOnPhone: true, isPlaying: false
        ))
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
        XCTAssertTrue(interruptions.mayStart(isOnPhone: false))
        XCTAssertFalse(interruptions.mayStart(isOnPhone: true))
    }

    func testHeadphonesConnectedDuringACallAreWhatCanThenBeLost() {
        var interruptions = playing(isOnPhone: true)
        _ = interruptions.began(wasPlaying: true, at: start)
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
        interruptions.carriedOn(isOnPhone: false)
        XCTAssertFalse(interruptions.mayStart(isOnPhone: true))
    }

    func testTheListenerRefusedTheAudioAfterALostOutputStillPlaysWhereTheyAsked() {
        var interruptions = playing()
        XCTAssertTrue(loseOutput(&interruptions, isPlaying: true))
        interruptions.listenerRefused(isOnPhone: true, at: start)
        XCTAssertEqual(interruptions.recommended(true), .carryOn)
        XCTAssertTrue(interruptions.mayStart(isOnPhone: true))
    }
}
