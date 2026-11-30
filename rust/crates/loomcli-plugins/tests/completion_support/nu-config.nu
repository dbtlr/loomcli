$env.PROMPT_COMMAND = {|| '@@PROMPT@@' }
$env.PROMPT_COMMAND_RIGHT = {|| '' }
$env.PROMPT_INDICATOR = ''
$env.PROMPT_INDICATOR_VI_INSERT = ''
$env.PROMPT_INDICATOR_VI_NORMAL = ''
$env.PROMPT_MULTILINE_INDICATOR = ''
$env.config.show_banner = false
$env.config.menus = ($env.config.menus | each {|m| if $m.name == completion_menu { $m | update type.columns 1 } else { $m } })

# Crossterm reads the byte of Ctrl-] as Ctrl-5. Return the edit buffer without running it.
$env.config.keybindings = ($env.config.keybindings | append {
  name: loom_readback
  modifier: control
  keycode: char_5
  mode: [emacs vi_insert vi_normal]
  event: {send: executehostcommand, cmd: "print ('@@LI' + 'NE@@' + (commandline)); commandline edit --replace ''"}
})
