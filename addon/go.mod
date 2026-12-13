module github.com/jafar-project/jafar/addon

go 1.27.3

require (
	github.com/jafar-project/jafar/core v0.0.0-00010101000000-000000000000
	github.com/nx-panel/addon-kit v0.6.0
)

require (
	golang.org/x/crypto v0.61.0 // indirect
	golang.org/x/mod v0.43.0 // indirect
	golang.org/x/net v0.64.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
	golang.org/x/text v0.45.0 // indirect
)

replace github.com/jafar-project/jafar/core => ../core
