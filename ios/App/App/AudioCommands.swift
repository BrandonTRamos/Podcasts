/// Decides which of JavaScript's commands the player is to do. `AudioPlugin` does that.
///
/// The player lasts for as long as the app runs, and what uses it needn't. iOS can end the web process, and the page
/// is then loaded again, with the same plugin. iOS can also take the window's memory back while audio plays, and the
/// next window has a plugin and a page of its own. The newest plugin alone uses the player, so that an older page,
/// which can outlast its window for a while, can't change what the new one shows.
struct AudioCommands<Plugin: AnyObject> {
    enum Answer: Equatable {
        case act
        /// It is for an episode that isn't loaded, as JavaScript hadn't heard that the player moved on. So nothing is
        /// done, but it has been taken up: JavaScript waits for a state that says so.
        case passOver
        /// It is from an older window's page.
        case refuse
    }

    /// The newest window's, or nil if that window has gone.
    private(set) weak var plugin: Plugin?
    /// The last command taken up, whichever page gave it.
    private(set) var last: String?

    /// A window has been made, with this plugin, which takes the place of any before it.
    mutating func connect(_ plugin: Plugin) {
        self.plugin = plugin
    }

    /// Takes a command up. `episode` is the only one that it is for, or nil if it doesn't matter which is loaded.
    mutating func take(_ command: String?, from plugin: Plugin, for episode: String?, loaded: String?) -> Answer {
        guard plugin === self.plugin else { return .refuse }
        last = command
        return episode == nil || episode == loaded ? .act : .passOver
    }
}
